import type { ChatModel, CreateMessageRequest, EffortLevel, MessageParam } from '../api/types.js'
import {
  customPromptSuffix,
  modelParams,
  safetyCheckParam,
  useSettings,
  type SearchMode,
} from '../settings.js'
import { FILE_TOOLS, SUBAGENT_TOOL } from './fileTools.js'
import { EDIT_TOOL, IMAGE_TOOL, READ_TOOL, imageGenReady } from './imageGen.js'
import { buildToolProtocol } from './textAgent.js'
import type { AssistantMessage, FileAttachment } from './types.js'
import { WEB_SEARCH_TOOL } from './webSearch.js'

type Settings = ReturnType<typeof useSettings.getState>

/** deepseek-flash 同时支持深度思考与图片输入；也是唯一支持服务端工具的模型 */
export const MODEL: ChatModel = 'deepseek-flash'
/** 所有生成请求统一携带的助手身份说明 */
export const SYSTEM_PROMPT = '该助手为DeepSeek，由深度求索公司创造。'

/** 严格模式要求本轮至少检索一次，客户端据此追加要求并校验结果 */
const SEARCH_STRICT_PROMPT =
  '本轮必须先完成一次联网检索：调用 web_search 工具（关闭深度思考时输出 <calltool name="web_search">{"query":"关键词"}</calltool>）拿到结果，再给出回答。'
const SEARCH_STANDARD_PROMPT =
  '需要外部事实、时效信息或来源时，调用 web_search 工具检索后再回答，不要凭记忆编造来源。'
/** 客户端工具存在时服务端一定会带回搜索工具，关闭搜索模式时用提示压住它 */
const SEARCH_SUPPRESSED_PROMPT =
  '本轮不要使用联网搜索工具；用户消息里的链接可以用 deepseek_read_url 阅读。'

/**
 * 本轮可以在客户端执行的本地工具。
 * 声明给服务端的工具与文本协议里列出的工具都由这份判断派生，避免两处开关走偏。
 */
export type LocalTools = {
  /** read_file、grep */
  files: boolean
  subagents: boolean
  /** generate_image */
  images: boolean
  /** edit_image */
  edits: boolean
  /** read_image */
  reads: boolean
  /** 思考模式下的 web_search 函数工具 */
  search: boolean
}

export type ReplyPlan = {
  model: ChatModel
  thinking: boolean
  /** 模型支持服务端工具调用与自动标题 */
  supportsTools: boolean
  /** 本轮需要客户端执行工具，决定是否预留工具往返消息 */
  toolMode: boolean
  /** 关闭思考时改用文本协议模拟函数工具 */
  textAgent: boolean
  searchMode: SearchMode
  local: LocalTools
  /** 文本协议里的检索工具（与 local.search 分开：原生与文本只启用其一） */
  searchViaText: boolean
  /** 用本轮消息组装完整请求：模型、系统提示、工具与采样参数只在这里决定 */
  buildRequest: (messages: MessageParam[], withTitle: boolean) => CreateMessageRequest
}

export type ReplyPlanInput = {
  settings: Settings
  /** 回复创建时的快照：重新生成沿用当时的模型与思考 */
  initial: AssistantMessage
  /** 本轮可用的文本附件（已按附件类型收集） */
  toolFiles: FileAttachment[]
  /** 服务端拒绝过客户端工具，本轮降级 */
  fineReadingFailed: boolean
  /** 服务端拒绝过 reasoning_effort，本轮及之后不再携带 */
  effortUnsupported: boolean
}

/** 扩展关闭时保持原语义：输入框的智能搜索开关决定是否声明搜索工具 */
export const resolveSearchMode = (settings: Settings): SearchMode => {
  if (settings.betterSearchEnabled) {
    return settings.searchMode
  }
  return settings.search ? 'smart' : 'off'
}

/**
 * 原生工具声明：客户端工具只能与 deepseek_web_search 一起声明，且必须开启思考。
 * 没有客户端工具时只带阅读链接，搜索开关决定是否再加服务端搜索。
 */
const declaredTools = (
  search: boolean,
  webSearch: boolean,
  files: boolean,
  subagents: boolean,
  images: boolean,
  edits: boolean,
  reads: boolean
): NonNullable<CreateMessageRequest['tools']> => {
  if (files || subagents || images || edits || reads || webSearch) {
    return [
      { type: 'deepseek_web_search', name: 'deepseek_web_search' },
      ...(webSearch ? [{ ...WEB_SEARCH_TOOL }] : []),
      ...(files ? FILE_TOOLS.map((tool) => ({ ...tool })) : []),
      ...(subagents ? [{ ...SUBAGENT_TOOL }] : []),
      ...(images ? [{ ...IMAGE_TOOL }] : []),
      ...(edits ? [{ ...EDIT_TOOL }] : []),
      ...(reads ? [{ ...READ_TOOL }] : []),
    ]
  }
  const tools: NonNullable<CreateMessageRequest['tools']> = [
    { type: 'deepseek_read_url', name: 'deepseek_read_url' },
  ]
  if (search) {
    tools.push({ type: 'deepseek_web_search', name: 'deepseek_web_search' })
  }
  return tools
}

/**
 * 一条回复的请求方案：模型、思考、搜索模式、工具声明与系统提示都在这里一次算清。
 * 以后要按开关整体切换运行方式（例如换模型族、换工具集）时，改这里即可，不必再翻 store。
 */
export const planReply = ({
  settings,
  initial,
  toolFiles,
  fineReadingFailed,
  effortUnsupported,
}: ReplyPlanInput): ReplyPlan => {
  // 扩展关闭时回到官方原设定；推理等级同理，关闭扩展或关闭深度思考都不携带该字段
  const model: ChatModel = settings.extensionsEnabled ? (initial.model ?? settings.model) : MODEL
  const thinking = initial.thinking ?? false
  const effort: EffortLevel =
    settings.extensionsEnabled && initial.thinking && !effortUnsupported ? settings.effort : 'off'
  const supportsTools = model === MODEL
  const searchMode = resolveSearchMode(settings)
  const searchEnabled = searchMode !== 'off'
  // 标准 / 严格：搜索做成客户端函数工具，思考模式走原生工具、关闭思考走文本协议
  const clientSearch = model === MODEL && (searchMode === 'standard' || searchMode === 'strict')
  const searchViaText = clientSearch && !thinking

  const files =
    !fineReadingFailed && settings.fineReadingEnabled && model === MODEL && toolFiles.length > 0
  // 子代理与附件无关：没有文件也能拆分任务、独立调研，只要是思考模式
  const subagents = !fineReadingFailed && settings.subagentsEnabled && model === MODEL && thinking
  // 图片生成：配置齐全时提供，思考模式走原生工具、关闭思考走文本协议
  const images = model === MODEL && imageGenReady(settings)
  // 编辑是独立工具：只有开启「支持编辑接口」时才提供，由模型决定生成还是编辑
  const edits = images && settings.imageGenSupportsEdit
  // 查看图片：开启图片生成即可把已生成的图放进上下文
  const reads = model === MODEL && settings.imageGenEnabled
  const textAgent =
    model === MODEL &&
    !thinking &&
    (searchViaText ||
      files ||
      images ||
      edits ||
      reads ||
      ((settings.subagentsEnabled || settings.cursorEnabled) && !fineReadingFailed))
  const toolMode =
    files ||
    subagents ||
    textAgent ||
    (clientSearch && thinking) ||
    ((images || edits || reads) && thinking)

  const local: LocalTools = { files, subagents, images, edits, reads, search: clientSearch }

  // 搜索工具的约束：标准 / 严格要求模型走客户端函数工具，关闭时禁止联网搜索
  const clientToolsInThinking =
    (files && thinking) ||
    subagents ||
    ((images || edits || reads) && thinking) ||
    (clientSearch && thinking)
  const searchPrompt =
    searchMode === 'strict'
      ? SEARCH_STRICT_PROMPT
      : searchMode === 'standard'
        ? SEARCH_STANDARD_PROMPT
        : !searchEnabled && clientToolsInThinking
          ? SEARCH_SUPPRESSED_PROMPT
          : ''
  // 自定义提示词追加在默认提示词之后，不受模型参数总开关影响
  const customPrompt = customPromptSuffix()
  const baseSystem = customPrompt ? `${SYSTEM_PROMPT}\n\n${customPrompt}` : SYSTEM_PROMPT
  const protocol = textAgent
    ? buildToolProtocol({
        search: searchViaText,
        files,
        subagents: settings.subagentsEnabled && !fineReadingFailed,
        cursor: settings.cursorEnabled && !fineReadingFailed,
        images,
        edits,
        reads,
      })
    : ''
  const system = [baseSystem, protocol, searchPrompt].filter(Boolean).join('\n\n')
  const tools = supportsTools
    ? declaredTools(
        searchEnabled,
        clientSearch && thinking,
        files && thinking,
        subagents,
        images && thinking,
        edits && thinking,
        reads && thinking
      )
    : null
  // 安全审核：关闭时不携带 safety_check，等同服务端默认的 low
  const safety = safetyCheckParam()
  const params = {
    ...(effort === 'off' ? {} : { reasoning_effort: effort }),
    ...(safety ? { safety_check: safety } : {}),
    ...modelParams(),
  }

  return {
    model,
    thinking,
    supportsTools,
    toolMode,
    textAgent,
    searchMode,
    local,
    searchViaText,
    buildRequest: (messages, withTitle) => ({
      model,
      system,
      messages,
      thinking: { type: thinking ? 'enabled' : 'disabled' },
      ...params,
      ...(tools ? { tools } : {}),
      ...(supportsTools && withTitle ? { title: { enabled: true } } : {}),
    }),
  }
}
