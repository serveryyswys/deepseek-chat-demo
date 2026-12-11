import { translate } from '../../i18n/index.js'
import type { ChatModel, MessageUsage } from '../api/types.js'
import { runFileTool } from './fileTools.js'
import { runBalanceTool } from './balanceTool.js'
import { loadFile } from './db.js'
import { runImageTool, runReadImageTool, runReadUrlImage } from './imageGen.js'
import { transcribeAudio } from '../spectrum/speech.js'
import { runFetchTool, runImageSearchTool, runSearchTool } from '../spectrum/search.js'
import { isChatModel, useSettings } from '../settings.js'
import { pickSubagentFiles, runSubagent } from './subagent.js'
import type { FileAttachment } from './types.js'

/** 本轮允许执行的工具：原生函数工具与文本协议共用同一套判断 */
export type ToolAllow = {
  files: boolean
  subagents: boolean
  images: boolean
  edits: boolean
  reads: boolean
  search: boolean
  /** 按关键词取网图直链 */
  imageSearch: boolean
  /** 非原生模型读取已知链接 */
  fetch: boolean
  /** 模型主动查询当前提供商的余额 */
  balance: boolean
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
  /** 模型谱固定了子代理模型时用它，未指定沿用主模型 */
  subagentModel?: ChatModel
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

const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|opus|flac|webm)$/i
const VIDEO_EXT = /\.(mp4|mov|mkv|avi|webm|m4v)$/i

const findFile = (files: FileAttachment[], value: string): FileAttachment | undefined =>
  files.find((file) => file.name === value || file.id === value) ??
  files.find((file) => file.name.toLowerCase() === value.toLowerCase())

const isAudio = (file: FileAttachment, blob: Blob): boolean =>
  AUDIO_EXT.test(file.name) || (file.mimeType || blob.type).startsWith('audio/')

const isVideo = (file: FileAttachment): boolean => VIDEO_EXT.test(file.name)

/** 固定存活时间：到点中止子代理；由 AI 决策时不限时 */
const withLifetime = (signal: AbortSignal): AbortSignal => {
  const settings = useSettings.getState()
  if (settings.subagentLifeMode !== 'fixed') {
    return signal
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), settings.subagentLifeMinutes * 60_000)
  signal.addEventListener('abort', () => {
    clearTimeout(timer)
    controller.abort()
  })
  return AbortSignal.any ? AbortSignal.any([signal, controller.signal]) : signal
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
      content: await runSearchTool(String(input.query ?? ''), {
        fallbackKey: apiKey,
        signal,
        onUsage: runtime.onUsage,
      }),
    }
  }
  if (name === 'image_search' && allow.imageSearch) {
    return { content: await runImageSearchTool(String(input.query ?? ''), signal) }
  }
  if (name === 'webfetch' && allow.fetch) {
    return { content: await runFetchTool(String(input.url ?? ''), signal) }
  }
  if (name === 'query_balance' && allow.balance) {
    return { content: await runBalanceTool(signal) }
  }
  // read 按附件类型分派：图片进上下文、音频走 ASR 转写、文本给正文；视频暂不支持
  if ((name === 'read' || name === 'read_image') && allow.reads) {
    const target = String(input.file ?? input.image ?? '').trim()
    const file = findFile(runtime.attached, target)
    // 网址先探测是不是图片：是就下载进图库并放进上下文，不是按网页正文读取
    if (!file && /^https?:\/\//i.test(target)) {
      const fetched = await runReadUrlImage(target, signal)
      if (fetched.kind === 'image') {
        return { content: fetched.content, images: fetched.images, files: fetched.files }
      }
      return { content: await runFetchTool(target, signal) }
    }
    if (!file) {
      return { content: `读取失败：对话里没有「${target}」这个附件。` }
    }
    if (!file.isImage) {
      const blob = await loadFile(file.id)
      if (!blob) {
        return { content: `读取失败：「${file.name}」的原件已不在本机。` }
      }
      if (isAudio(file, blob)) {
        try {
          const text = await transcribeAudio(blob, apiKey, signal)
          return { content: `音频「${file.name}」的转写：\n${text}` }
        } catch (error) {
          return {
            content: `音频转写失败：${error instanceof Error ? error.message : String(error)}`,
          }
        }
      }
      if (isVideo(file)) {
        return {
          content: `「${file.name}」是视频：当前版本不支持读取视频。`,
        }
      }
      const text = await blob.text()
      const body = text.slice(0, 4000)
      return {
        content: `文本「${file.name}」的前 ${Math.min(text.length, 4000)} 个字符：\n${body}`,
      }
    }
    const result = await runReadImageTool({ image: target }, runtime.attached, signal)
    return { content: result.content, images: result.images }
  }
  if ((name === 'generate_image' && allow.images) || (name === 'edit_image' && allow.edits)) {
    const result = await runImageTool(name, input, runtime.attached, signal)
    return { content: result.content, files: result.files }
  }
  if (name === 'dispatch_subagent' && allow.subagents) {
    // AI 决策模型时，把 model 参数里认得出的内置模型用在这次派遣上
    const asked = isChatModel(input.model) ? input.model : undefined
    const content = await runSubagent({
      apiKey,
      model: asked ?? runtime.subagentModel ?? model,
      task: String(input.task ?? ''),
      files: pickSubagentFiles(runtime.files, normalizeFiles(input)),
      depth: 1,
      maxDepth: runtime.maxSubagentDepth,
      signal: withLifetime(signal),
      onUsage: runtime.onUsage,
    })
    return { content: content || translate('subagentEmptyResult') }
  }
  return { content: await runFileTool(name, input, runtime.files) }
}
