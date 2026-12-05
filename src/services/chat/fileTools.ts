import type { ClientToolDefinition } from '../api/types.js'
import { isTextPreviewable } from '../textFiles.js'
import { loadFile } from './db.js'
import type { FileAttachment } from './types.js'

/**
 * 精细阅读工具：把文件留在本地，由模型按行读取或正则检索。
 * 只处理用户上传的文本类附件，二进制文件在清单里已被排除。
 */

/** 一次 read_file 最多返回的行数 */
const MAX_READ_LINES = 400
/** 单次工具结果的字符上限，避免一次把上下文塞满 */
const MAX_RESULT_CHARS = 24_000
/** grep 默认与最大匹配条数 */
const DEFAULT_GREP_LIMIT = 40
const MAX_GREP_LIMIT = 80
/** 单行最多展示的字符数：压缩过的 HTML/JS 一行可能有几十万字符 */
const MAX_LINE_CHARS = 4_000
/** grep 每条匹配展示的最大字符数 */
const MAX_MATCH_CHARS = 240

export const FILE_TOOLS: ClientToolDefinition[] = [
  {
    name: 'read_file',
    description:
      '按行读取用户上传的文本文件（代码、txt、md、json 等）。当文件未完整出现在上下文中时使用。一次最多读取 400 行，行号从 1 开始。',
    input_schema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: '文件名，例如 DatabaseManager.ts' },
        start_line: { type: 'integer', description: '起始行号，从 1 开始' },
        end_line: { type: 'integer', description: '结束行号（含）' },
        start_char: {
          type: 'integer',
          description: '从起始行的第几个字符开始（压缩过的单行文件用于继续读取）',
        },
      },
      required: ['file'],
    },
  },
  {
    name: 'grep',
    description:
      '在用户上传的文本文件中按正则表达式搜索，返回匹配的文件名、行号与整行内容。用于快速定位代码位置。',
    input_schema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'JavaScript 正则表达式' },
        file: { type: 'string', description: '可选，只搜索指定文件' },
        max_results: { type: 'integer', description: '最多返回条数，默认 40，上限 80' },
      },
      required: ['pattern'],
    },
  },
]

/** 子代理派遣：参数里的文件列表限定子代理可读取的范围 */
export const subagentTool = (models: string[]): ClientToolDefinition =>
  models.length === 0
    ? SUBAGENT_TOOL
    : {
        ...SUBAGENT_TOOL,
        description: `${SUBAGENT_TOOL.description}可选的子代理模型（写进 model 参数）：${models.join('、')}。`,
      }

export const SUBAGENT_TOOL: ClientToolDefinition = {
  name: 'dispatch_subagent',
  description:
    '派遣子代理处理一个独立的子任务。子代理可以读取你指定的文件，并返回它的结论。适合把大任务拆成多步、分别查看不同文件。',
  input_schema: {
    type: 'object',
    properties: {
      task: { type: 'string', description: '交给子代理的任务说明，尽量具体' },
      files: {
        type: 'array',
        items: { type: 'string' },
        description: '允许子代理读取的文件名；留空表示使用全部已上传文件',
      },
      model: {
        type: 'string',
        description: '子代理使用的模型 ID；留空由你按任务性质挑选',
      },
    },
    required: ['task'],
  },
}

/** 已解码的全文按附件 id 缓存，避免同一轮多次读取反复解码 */
const textCache = new Map<string, string>()

const loadText = async (file: FileAttachment): Promise<string> => {
  const cached = textCache.get(file.id)
  if (cached !== undefined) {
    return cached
  }
  const blob = await loadFile(file.id)
  if (!blob) {
    throw new Error('找不到文件原件，可能已被清理')
  }
  const text = await blob.text()
  textCache.set(file.id, text)
  return text
}

const findFile = (files: FileAttachment[], name: string): FileAttachment | undefined => {
  const target = name.trim().toLowerCase()
  if (!target) {
    return undefined
  }
  return (
    files.find((file) => file.name.toLowerCase() === target) ??
    files.find((file) => file.name.toLowerCase().includes(target))
  )
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)

const readFile = async (files: FileAttachment[], input: Record<string, unknown>) => {
  const name = String(input.file ?? '')
  const file = findFile(files, name)
  if (!file) {
    return `没有找到文件「${name}」。可用文件：${files.map((item) => item.name).join('、')}`
  }
  const text = await loadText(file)
  const lines = text.split('\n')
  const start = Math.max(1, Math.floor(Number(input.start_line ?? input.start) || 1))
  const end = Math.min(
    lines.length,
    Math.max(start, Math.floor(Number(input.end_line ?? input.end) || start + MAX_READ_LINES - 1)),
    start + MAX_READ_LINES - 1
  )
  if (start > lines.length) {
    return `${file.name} 共 ${lines.length} 行，起始行 ${start} 超出范围。`
  }
  const startChar = Math.max(0, Math.floor(Number(input.start_char) || 0))
  const rows: string[] = []
  let used = 0
  let lastLine = start - 1
  let truncated: { line: number; next: number } | null = null
  for (let lineNo = start; lineNo <= end; lineNo += 1) {
    const line = lines[lineNo - 1]
    const offset = lineNo === start ? startChar : 0
    let piece = line.slice(offset)
    if (piece.length > MAX_LINE_CHARS) {
      piece = piece.slice(0, MAX_LINE_CHARS)
      truncated = { line: lineNo, next: offset + MAX_LINE_CHARS }
    }
    const row = `${lineNo}\t${piece}`
    if (used + row.length > MAX_RESULT_CHARS) {
      break
    }
    rows.push(row)
    lastLine = lineNo
    used += row.length + 1
  }
  const hint = truncated
    ? `\n第 ${truncated.line} 行过长，可用 start_line=${truncated.line} start_char=${truncated.next} 继续读取`
    : lastLine < end
      ? `\n已返回至第 ${lastLine} 行，可用 start_line=${lastLine + 1} 继续`
      : end < lines.length
        ? `\n已返回 ${start}-${end} 行，可用 start_line=${end + 1} 继续`
        : ''
  return `${file.name} 第 ${start}-${Math.max(start, lastLine)} 行（共 ${lines.length} 行）：\n${rows.join('\n')}${hint}`
}

const grepFiles = async (files: FileAttachment[], input: Record<string, unknown>) => {
  const pattern = String(input.pattern ?? '')
  let regex: RegExp
  try {
    regex = new RegExp(pattern, 'i')
  } catch {
    return `正则表达式无效：${pattern}`
  }
  const limit = Math.min(
    MAX_GREP_LIMIT,
    Math.max(1, Math.floor(Number(input.max_results) || DEFAULT_GREP_LIMIT))
  )
  const scope = input.file ? [findFile(files, String(input.file))].filter(Boolean) : files
  if (scope.length === 0) {
    return `没有找到文件「${String(input.file)}」。可用文件：${files.map((item) => item.name).join('、')}`
  }
  const matches: string[] = []
  for (const file of scope) {
    if (!file) {
      continue
    }
    const lines = (await loadText(file)).split('\n')
    for (let index = 0; index < lines.length; index += 1) {
      if (regex.test(lines[index])) {
        matches.push(`${file.name}:${index + 1}: ${clip(lines[index].trim(), MAX_MATCH_CHARS)}`)
        if (matches.length >= limit) {
          break
        }
      }
    }
    if (matches.length >= limit) {
      break
    }
  }
  if (matches.length === 0) {
    return `没有找到匹配「${pattern}」的内容。`
  }
  return clip(
    `匹配「${pattern}」共 ${matches.length} 条：\n${matches.join('\n')}`,
    MAX_RESULT_CHARS
  )
}

/** 执行一次工具调用，返回给模型的工具结果文本 */
export const runFileTool = async (
  name: string,
  input: unknown,
  files: FileAttachment[]
): Promise<string> => {
  const args = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  try {
    if (name === 'read_file') {
      return await readFile(files, args)
    }
    if (name === 'grep') {
      return await grepFiles(files, args)
    }
    return `未知工具：${name}`
  } catch (error) {
    return `工具执行失败：${error instanceof Error ? error.message : String(error)}`
  }
}

/** 会话里可供工具读取的文本附件（去重，含历史轮次） */
export const collectTextFiles = (files: FileAttachment[]): FileAttachment[] => {
  const seen = new Set<string>()
  return files.filter((file) => {
    if (file.isImage || !isTextPreviewable(file.name) || seen.has(file.id)) {
      return false
    }
    seen.add(file.id)
    return true
  })
}
