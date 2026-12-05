import { translate } from '../../i18n/index.js'
import type { ChatModel, MessageUsage } from '../api/types.js'
import { runFileTool } from './fileTools.js'
import { runImageTool, runReadImageTool } from './imageGen.js'
import { pickSubagentFiles, runSubagent } from './subagent.js'
import type { FileAttachment } from './types.js'
import { searchToolResult } from './webSearch.js'

/** 本轮允许执行的工具：原生函数工具与文本协议共用同一套判断 */
export type ToolAllow = {
  files: boolean
  subagents: boolean
  images: boolean
  edits: boolean
  reads: boolean
  search: boolean
}

export type ToolRuntime = {
  apiKey: string
  model: ChatModel
  signal: AbortSignal
  /** 可读取的文本附件 */
  files: FileAttachment[]
  /** 可放进上下文的图片附件（历史与本轮） */
  attached: FileAttachment[]
  maxSubagentDepth: number
  onUsage: (usage: MessageUsage) => void
  allow: ToolAllow
}

export type ToolOutcome = {
  content: string
  /** 随工具结果一起放进上下文的图片 file_id */
  images?: string[]
  /** 本轮新生成、需要挂到回答上的附件 */
  files?: FileAttachment[]
}

/** 文本协议里的 files 是逗号分隔的字符串，统一成数组 */
const normalizeFiles = (input: Record<string, unknown>): Record<string, unknown> => {
  const files = input.files
  if (typeof files !== 'string') {
    return input
  }
  return {
    ...input,
    files: files
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean),
  }
}

/**
 * 执行一次客户端工具调用。原生函数工具与文本协议都走这里，
 * 因此“模型要什么 → 本地做什么”只有一份实现。
 */
export const runToolCall = async (
  name: string,
  rawInput: unknown,
  runtime: ToolRuntime
): Promise<ToolOutcome> => {
  const input = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<
    string,
    unknown
  >
  const { apiKey, model, signal, allow } = runtime
  if (name === 'web_search' && allow.search) {
    return {
      content: await searchToolResult(input, {
        apiKey,
        signal,
        onUsage: runtime.onUsage,
      }),
    }
  }
  if (name === 'read_image' && allow.reads) {
    const result = await runReadImageTool(input, runtime.attached, signal)
    return { content: result.content, images: result.images }
  }
  if ((name === 'generate_image' && allow.images) || (name === 'edit_image' && allow.edits)) {
    const result = await runImageTool(name, input, runtime.attached, signal)
    return { content: result.content, files: result.files }
  }
  if (name === 'dispatch_subagent' && allow.subagents) {
    const content = await runSubagent({
      apiKey,
      model,
      task: String(input.task ?? ''),
      files: pickSubagentFiles(runtime.files, normalizeFiles(input)),
      depth: 1,
      maxDepth: runtime.maxSubagentDepth,
      signal,
      onUsage: runtime.onUsage,
    })
    return { content: content || translate('subagentEmptyResult') }
  }
  return { content: await runFileTool(name, input, runtime.files) }
}
