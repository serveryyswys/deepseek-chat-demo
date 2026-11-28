import { estimateTokens, isTextPreviewable } from '../textFiles.js'
import { loadFile } from './db.js'
import type { Message } from './types.js'

/**
 * 服务端单条请求的输入上限约 32768 token：超过时整条返回 user input too long，
 * 不会像官网网页端那样静默截断，所以这里必须先截断再发送。
 */
const REQUEST_INPUT_LIMIT = 32_768
/** 给回答与思考留出的输出空间 */
const OUTPUT_RESERVE = 8_000
/** system 提示、工具定义与本地估算误差的余量 */
const FIXED_RESERVE = 4_000
/** 单个附件至少分到的 token，避免多文件时每份都被切得过碎 */
const MIN_SHARE = 1_000
/** 超过该大小不在内存里整段解码，只读取需要的前缀 */
const DECODE_LIMIT = 8 * 1024 * 1024
/** 无法整段解码时按 UTF-8 约 3 字节/token 估算 */
const BYTES_PER_TOKEN = 3

export type FileExcerpts = {
  /** serverId → 截断后的正文（带文件名与占比说明），命中的文件不再作为 document 发送 */
  texts: Map<string, string>
  /** 全部附件实际能读到的比例，100 表示没有截断 */
  percent: number
}

type Candidate = {
  id: string
  serverId: string
  name: string
  size: number
  tokens: number
  /** 原文长度（字符数）；大文件没有解码时用字节数近似 */
  length: number
  /** 已解码的全文；超过解码上限时为空 */
  text?: string
}

/** 上下文里文本附件以外的占用：正文、图片与非文本附件 */
const estimateContextTokens = (messages: Message[], excluded: Set<string>) => {
  let total = 0
  for (const message of messages) {
    if (message.role !== 'user') {
      for (const block of message.blocks) {
        if (block.type === 'text') {
          total += estimateTokens(block.text)
        } else if (block.type === 'thinking') {
          total += estimateTokens(block.thinking)
        }
      }
      continue
    }
    total += estimateTokens(message.content)
    for (const file of message.files) {
      if (file.serverId && excluded.has(file.serverId)) {
        continue
      }
      total += file.isImage ? 1_500 : Math.ceil(file.size / BYTES_PER_TOKEN)
    }
  }
  return total
}

/** 大文件只读取需要的前缀：按 4 字节/字符取字节，解码后按字符截断 */
const readPrefix = async (item: Candidate, chars: number) => {
  const blob = await loadFile(item.id).catch(() => null)
  if (!blob) {
    return ''
  }
  const slice = blob.slice(0, Math.min(blob.size, chars * 4))
  const buffer = await slice.arrayBuffer()
  return new TextDecoder()
    .decode(buffer)
    .replace(/\uFFFD+$/, '')
    .slice(0, chars)
}

/**
 * 文本附件按剩余上下文分配预算：总量放得下时全部交给 document 由服务端读取，
 * 放不下才本地截断。服务端会把 document 全文计入输入 token，超过窗口整条拒绝。
 */
export const buildFileExcerpts = async (messages: Message[]): Promise<FileExcerpts> => {
  const files = new Map<string, { id: string; name: string; size: number }>()
  for (const message of messages) {
    if (message.role !== 'user') {
      continue
    }
    for (const file of message.files) {
      if (!file.serverId || file.isImage || !isTextPreviewable(file.name)) {
        continue
      }
      files.set(file.serverId, { id: file.id, name: file.name, size: file.size })
    }
  }
  const texts = new Map<string, string>()
  if (files.size === 0) {
    return { texts, percent: 100 }
  }

  const candidates: Candidate[] = []
  for (const [serverId, file] of files) {
    if (file.size <= DECODE_LIMIT) {
      const blob = await loadFile(file.id).catch(() => null)
      if (!blob) {
        continue
      }
      const text = await blob.text()
      candidates.push({
        ...file,
        serverId,
        tokens: estimateTokens(text),
        length: text.length,
        text,
      })
    } else {
      // 超大文件不解码，按体积估算 token 与字符数
      candidates.push({
        ...file,
        serverId,
        tokens: Math.ceil(file.size / BYTES_PER_TOKEN),
        length: file.size,
      })
    }
  }
  if (candidates.length === 0) {
    return { texts, percent: 100 }
  }

  const budget = Math.max(
    MIN_SHARE * candidates.length,
    REQUEST_INPUT_LIMIT -
      OUTPUT_RESERVE -
      FIXED_RESERVE -
      estimateContextTokens(messages, new Set(candidates.map((item) => item.serverId)))
  )
  const total = candidates.reduce((sum, item) => sum + item.tokens, 0)
  // 放得下就整份交给 document，不做截断
  if (total <= budget) {
    return { texts, percent: 100 }
  }

  const share = Math.max(MIN_SHARE, Math.floor(budget / candidates.length))
  let kept = 0
  for (const item of candidates) {
    if (item.tokens <= share) {
      kept += item.tokens
      continue
    }
    const chars = Math.max(200, Math.floor((item.length * share) / item.tokens))
    const prefix =
      item.text !== undefined ? item.text.slice(0, chars) : await readPrefix(item, chars)
    if (!prefix) {
      continue
    }
    const percent = Math.max(1, Math.round((chars / item.length) * 100))
    kept += share
    texts.set(
      item.serverId,
      `【附件 ${item.name}，原文超出长度限制，仅提供前 ${percent}%】\n${prefix}`
    )
  }
  return { texts, percent: total > 0 ? Math.max(1, Math.floor((kept / total) * 100)) : 100 }
}
