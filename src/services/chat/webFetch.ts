import type { ClientToolDefinition } from '../api/types.js'
import { relayUrl } from './relay.js'

/** 非 DeepSeek 模型没有服务端检索：降级为读取已知链接的正文 */
export const WEBFETCH_TOOL: ClientToolDefinition = {
  name: 'webfetch',
  description: '读取一个网页的正文。用户给出链接、或需要核对某个页面内容时调用。',
  input_schema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: '要读取的完整网址，必须带 http:// 或 https://' },
    },
    required: ['url'],
  },
}

const MAX_CHARS = 6000

const clip = (text: string): string =>
  text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}\n…（已截断）` : text

const request = async (url: string, signal: AbortSignal): Promise<string | null> => {
  const response = await fetch(url, { signal, headers: { Accept: 'text/plain' } })
  if (!response.ok) {
    return null
  }
  const text = (await response.text()).trim()
  return text || null
}

/**
 * 先走自己的中转，再回退公共阅读器。
 * 国内到 r.jina.ai 被 DNS 污染，中转是唯一稳定通路。
 */
export const runWebFetch = async (url: string, signal: AbortSignal): Promise<string> => {
  const target = url.trim()
  if (!/^https?:\/\//i.test(target)) {
    return '读取失败：网址需要以 http:// 或 https:// 开头。'
  }
  const relay = relayUrl({ url: target })
  try {
    if (relay) {
      try {
        const text = await request(relay, signal)
        if (text) {
          return clip(text)
        }
      } catch (error) {
        if (signal.aborted) {
          throw error
        }
      }
    }
    const text = await request(`https://r.jina.ai/${target}`, signal)
    if (!text) {
      return '读取失败：网页没有返回可提取的正文。'
    }
    return clip(text)
  } catch (error) {
    return `读取失败：${error instanceof Error ? error.message : String(error)}`
  }
}
