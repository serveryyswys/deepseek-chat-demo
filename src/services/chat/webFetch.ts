import type { ClientToolDefinition } from '../api/types.js'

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

/** 通过只读的正文提取服务抓取页面，避开浏览器跨域限制 */
export const runWebFetch = async (url: string, signal: AbortSignal): Promise<string> => {
  const target = url.trim()
  if (!/^https?:\/\//i.test(target)) {
    return '读取失败：网址需要以 http:// 或 https:// 开头。'
  }
  try {
    const response = await fetch(`https://r.jina.ai/${target}`, {
      signal,
      headers: { Accept: 'text/plain' },
    })
    if (!response.ok) {
      return `读取失败：网页返回 ${response.status}。`
    }
    const text = (await response.text()).trim()
    if (!text) {
      return '读取失败：页面没有可提取的正文。'
    }
    return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}\n…（已截断）` : text
  } catch (error) {
    return `读取失败：${error instanceof Error ? error.message : String(error)}`
  }
}
