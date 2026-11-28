import type { ClientToolDefinition } from '../api/types.js'
import { hideToolCallXml } from './textAgent.js'
import type { ReplyBlock } from './types.js'

/**
 * AI 光标：模型在已经写出的正文里移动插入点、删除或覆盖自己写过的句子。
 * 前端按内容块重放得到最终文本与插入点，继续生成的内容插入到插入点；
 * 服务端上下文保持不变，修改结果通过工具结果告知模型。
 */

export const CURSOR_TOOL_NAME = 'cursor'

export type CursorMode = 'add' | 'reset' | 'del' | 'cover'

export type CursorCommand = {
  mode: CursorMode
  /** add：插入点前的文字 */
  pre?: string
  /** add：插入点后的文字，与 pre 一起用于定位 */
  next?: string
  /** add：定位不到 pre/next 时的关键匹配词 */
  anchor?: string
  /** del / cover：要删除或替换的原句 */
  target?: string
  /** cover：替换成的新句 */
  replacement?: string
}

export type CursorState = { text: string; caret: number }

/** 一次删除或覆盖的完整信息，供前端播放退格与输入动画 */
export type CursorEdit = {
  id: string
  mode: 'del' | 'cover'
  /** 修改前的完整正文 */
  before: string
  /** 修改后的完整正文 */
  after: string
  /** target 在 before 中的起点 */
  from: number
  /** 被删除的原文 */
  target: string
  /** cover 的替换文本，del 为空串 */
  replacement: string
}

/**
 * 工具在正文里的位置用私有区字符占位，字符本身编码工具序号：
 * 光标改到前面再插工具时，正文顺序与工具顺序不同，渲染时按字符取回对应工具即可。
 */
const TOOL_MARK_BASE = 0xe100
const TOOL_MARK_PATTERN = /[\uE100-\uEFFF]/

export const toolMark = (index: number) => String.fromCharCode(TOOL_MARK_BASE + index)

/** 渲染时从标记字符取回工具序号 */
export const toolMarkIndex = (char: string) => char.charCodeAt(0) - TOOL_MARK_BASE

/** 匹配正文里的工具标记；每次新建，避免共享正则的 lastIndex 状态 */
export const toolMarkRegex = () => /[\uE100-\uEFFF]/g

const hasToolMark = (text: string) => TOOL_MARK_PATTERN.test(text)

/** 正文中间的工具行数据 */
export type InlineTool = {
  id: string
  name: string
  input: Record<string, unknown>
  status: 'running' | 'done' | 'failed'
}

export type CursorView = {
  /** 插入点字符位置，等于正文长度时表示在末尾 */
  caret: number
  /** 正文的生成脚本，前端按同一个字符预算播放 */
  steps: CursorStep[]
  /** 正文中间的工具行，按出现顺序排列 */
  tools: InlineTool[]
}

/**
 * 正文生成脚本的一步，前端按顺序逐步写出：
 * insert 写正文，erase 退格，tool 插入工具行，move 只是移动插入点（不消耗预算）。
 */
export type CursorStep =
  | { kind: 'insert'; at: number; text: string; animated?: boolean }
  | { kind: 'erase'; at: number; count: number }
  | { kind: 'tool'; at: number; index: number }
  /** from → at 是要走的一段距离，播放时光标按距离滑过去，不是瞬移 */
  | { kind: 'move'; from: number; at: number }

export const CURSOR_TOOL: ClientToolDefinition = {
  name: CURSOR_TOOL_NAME,
  description:
    '在已经写出的正文里移动插入点或修改自己的文字。mode=add 用 pre/next 定位，之后输出的内容会插入到光标处；reset 回到文末；del 删除 target；cover 把 target 换成 replacement。target 必须与正文一字不差。',
  input_schema: {
    type: 'object',
    properties: {
      mode: {
        type: 'string',
        enum: ['add', 'reset', 'del', 'cover'],
        description: 'add 定位并继续写，reset 回到文末，del 删除，cover 覆盖',
      },
      pre: { type: 'string', description: 'add：光标前的文字，光标插在它后面' },
      next: { type: 'string', description: 'add：光标后的文字，可选，用于精确定位' },
      anchor: { type: 'string', description: 'add：找不到 pre/next 时的关键匹配词' },
      target: { type: 'string', description: 'del/cover：要删除或替换的原句' },
      replacement: { type: 'string', description: 'cover：替换成的新句' },
    },
    required: ['mode'],
  },
}

/** 参数来自模型，全部规范化成字符串，mode 不合法时按 add 处理 */
export const decodeCursorCommand = (input: unknown): CursorCommand => {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const mode = String(raw.mode ?? 'add').toLowerCase()
  const text = (value: unknown) =>
    typeof value === 'string' && value.length > 0 ? value : undefined
  return {
    mode: (['add', 'reset', 'del', 'cover'].includes(mode) ? mode : 'add') as CursorMode,
    pre: text(raw.pre),
    next: text(raw.next),
    anchor: text(raw.anchor),
    target: text(raw.target),
    replacement: typeof raw.replacement === 'string' ? raw.replacement : undefined,
  }
}

/** 在已写出正文里定位插入点：pre 与 next 之间优先，其次是 anchor 之后 */
const locateCaret = (text: string, cmd: CursorCommand): number => {
  const { pre, next, anchor } = cmd
  if (pre && next) {
    const at = text.lastIndexOf(pre + next)
    if (at >= 0) {
      return at + pre.length
    }
  }
  if (pre) {
    const at = text.lastIndexOf(pre)
    if (at >= 0) {
      return at + pre.length
    }
  }
  if (next) {
    const at = text.lastIndexOf(next)
    if (at >= 0) {
      return at
    }
  }
  if (anchor) {
    const at = text.lastIndexOf(anchor)
    if (at >= 0) {
      return at + anchor.length
    }
  }
  return -1
}

const insertAt = (state: CursorState, chunk: string): CursorState => ({
  text: state.text.slice(0, state.caret) + chunk + state.text.slice(state.caret),
  caret: state.caret + chunk.length,
})

export type CursorResult = {
  state: CursorState
  /** 全部原地修改用 before/after 完整文本，便于前端播放动画 */
  edit?: Omit<CursorEdit, 'id'>
  /** 工具结果：告诉模型这次修改的结果 */
  message: string
}

/** 执行一条光标指令；找不到目标时保持原状并把失败原因写进结果 */
export const applyCursorCommand = (state: CursorState, cmd: CursorCommand): CursorResult => {
  switch (cmd.mode) {
    case 'reset':
      return {
        state: { ...state, caret: state.text.length },
        message: '光标已回到文末，后续内容正常追加。',
      }
    case 'add': {
      const at = locateCaret(state.text, cmd)
      if (at < 0) {
        return {
          state: { text: state.text, caret: state.text.length },
          message: '没有找到定位文字，光标保持在文末。',
        }
      }
      const hint = cmd.pre ?? cmd.next ?? cmd.anchor ?? ''
      return {
        state: { text: state.text, caret: at },
        message: `光标已定位在「${hint}」之后。接下来输出的内容会插入到这里，不要重复已经写过的文字。`,
      }
    }
    case 'del': {
      const target = cmd.target ?? ''
      if (hasToolMark(target)) {
        return {
          state,
          message: '要删除的句子跨过了工具调用，工具调用与结果不能被修改，正文未改动。',
        }
      }
      const at = target ? state.text.lastIndexOf(target) : -1
      if (at < 0) {
        return { state, message: '没有找到要删除的原句，正文未改动。' }
      }
      const after = state.text.slice(0, at) + state.text.slice(at + target.length)
      const snippet = after.slice(Math.max(0, at - 60), at + 80)
      return {
        state: { text: after, caret: at },
        edit: {
          mode: 'del',
          before: state.text,
          after,
          from: at,
          target,
          replacement: '',
        },
        message: `已删除「${target}」。修改后这一段是：「${snippet}」。`,
      }
    }
    case 'cover': {
      const target = cmd.target ?? ''
      const replacement = cmd.replacement ?? ''
      if (hasToolMark(target) || hasToolMark(replacement)) {
        return {
          state,
          message: '要修改的句子跨过了工具调用，工具调用与结果不能被修改，正文未改动。',
        }
      }
      const at = target ? state.text.lastIndexOf(target) : -1
      if (at < 0) {
        return { state, message: '没有找到要修改的原句，正文未改动。' }
      }
      const after = state.text.slice(0, at) + replacement + state.text.slice(at + target.length)
      const snippet = after.slice(Math.max(0, at - 60), at + replacement.length + 80)
      return {
        state: { text: after, caret: at + replacement.length },
        edit: {
          mode: 'cover',
          before: state.text,
          after,
          from: at,
          target,
          replacement,
        },
        message: `已把「${target}」改成「${replacement}」。修改后这一段是：「${snippet}」。`,
      }
    }
  }
}

/**
 * 按内容块重放正文：文本块插入到当前光标，光标工具块移动光标或就地改文本。
 * 返回最终正文、插入点与最近一次删除/覆盖。
 */
export const replayCursorBlocks = (
  blocks: ReplyBlock[]
): { state: CursorState; edit: CursorEdit | null } => {
  let state: CursorState = { text: '', caret: 0 }
  let edit: CursorEdit | null = null
  for (const block of blocks) {
    if (block.type === 'text') {
      if (block.isTemplate) {
        continue
      }
      state = insertAt(state, block.text)
      continue
    }
    if (block.type !== 'tool_use' || block.name !== CURSOR_TOOL_NAME) {
      continue
    }
    const result = applyCursorCommand(state, decodeCursorCommand(block.input))
    state = result.state
    if (result.edit) {
      edit = { id: block.id, ...result.edit }
    }
  }
  return { state, edit }
}

/** 工具结果：重放到该工具之前的正文，执行后再告诉模型结果 */
export const runCursorTool = (blocks: ReplyBlock[], block: ReplyBlock): string => {
  if (block.type !== 'tool_use') {
    return '光标工具参数无效。'
  }
  const before = replayCursorBlocks(blocks.slice(0, blocks.indexOf(block)))
  const result = applyCursorCommand(before.state, decodeCursorCommand(block.input))
  return result.message
}

/**
 * 生成正文的播放脚本：文本块写到当前插入点，光标指令移动插入点或就地修改，
 * 其它工具在当前位置留下工具行。脚本只描述“正文怎么写出来”，
 * 前端按同一个字符预算播放，输出与光标动画因此共用一条时间线。
 */
export const buildCursorScript = (
  blocks: ReplyBlock[]
): { steps: CursorStep[]; text: string; caret: number; tools: InlineTool[] } => {
  let state: CursorState = { text: '', caret: 0 }
  const steps: CursorStep[] = []
  const tools: InlineTool[] = []
  for (const block of blocks) {
    if (block.type === 'text') {
      if (block.isTemplate) {
        continue
      }
      // 文本工具指令不能出现在正文里，出现即隐藏其后内容（含流式中的半截标签）
      const text = hideToolCallXml(block.text)
      if (!text) {
        continue
      }
      steps.push({ kind: 'insert', at: state.caret, text })
      state = insertAt(state, text)
      continue
    }
    if (block.type !== 'tool_use') {
      continue
    }
    if (block.name !== CURSOR_TOOL_NAME) {
      // 工具行插在正文当前位置，光标移动过时会落在中间
      const index = tools.length
      tools.push({
        id: block.id,
        name: block.name,
        input: (block.input as Record<string, unknown> | undefined) ?? {},
        status: block.status ?? 'running',
      })
      steps.push({ kind: 'tool', at: state.caret, index })
      state = insertAt(state, toolMark(index))
      continue
    }
    const before = state
    const result = applyCursorCommand(before, decodeCursorCommand(block.input))
    state = result.state
    const edit = result.edit
    if (edit) {
      // 删除与覆盖共用一段动画：先退格删掉原句，再逐字写出新句
      steps.push({ kind: 'erase', at: edit.from, count: edit.target.length })
      if (edit.replacement) {
        steps.push({ kind: 'insert', at: edit.from, text: edit.replacement, animated: true })
      }
      continue
    }
    if (state.caret !== before.caret) {
      steps.push({ kind: 'move', from: before.caret, at: state.caret })
    }
  }
  return { steps, text: state.text, caret: state.caret, tools }
}

/** 正文里去掉工具行标记，用于复制与上下文 */
export const stripToolMarks = (text: string) => text.replace(toolMarkRegex(), '')
