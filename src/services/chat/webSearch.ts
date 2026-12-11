import { translate } from '../../i18n/index.js'
import { streamMessage } from '../api/client.js'
import type {
  ClientToolDefinition,
  CreateMessageRequest,
  MessageParam,
  MessageUsage,
} from '../api/types.js'

/**
 * 标准 / 严格模式下的联网检索：模型主动调用 web_search 工具，
 * 由客户端发起一次只做检索的请求，把标题、链接与摘要作为工具结果交回模型。
 */
export const WEB_SEARCH_TOOL: ClientToolDefinition = {
  name: 'web_search',
  description: '联网检索。需要最新事实、外部资料或不确定的内容时调用它，返回网页标题、链接与摘要。',
  input_schema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: '检索关键词，可包含多个词' },
    },
    required: ['query'],
  },
}

/** 图片检索：按关键词找网图，返回图片直链与来源页面；要看图再用 read */
export const IMAGE_SEARCH_TOOL: ClientToolDefinition = {
  name: 'image_search',
  description: [
    '按关键词搜索网络图片，返回图片直链与来源页面，结果是图片地址而不是网页正文。',
    '要真的看到某张图、描述它或判断是否合适时，再对图片地址调用 read。',
  ].join(''),
  input_schema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: '想找的画面，越具体越好' },
    },
    required: ['query'],
  },
}

/** 一次检索最多回传的结果条数，避免长结果挤占上下文 */
const MAX_RESULTS = 8
/** 每条摘要保留的字符数 */
const MAX_SNIPPET = 300
/** 只能做检索的检索器身份，避免它直接回答问题 */
const SEARCH_SYSTEM = `你是一个检索器：只调用 deepseek_web_search 检索给定关键词，并列出可用的网页结果。
不要回答问题、不要给建议、不要补充常识，只输出检索到的网页标题、链接与摘要。`

export type WebSearchOptions = {
  apiKey: string
  query: string
  signal: AbortSignal
  onUsage?: (usage: MessageUsage) => void
}

type SearchHit = { title: string; url: string; snippet: string }

const clip = (value: string) =>
  value.length > MAX_SNIPPET ? `${value.slice(0, MAX_SNIPPET)}…` : value

const format = (hits: SearchHit[]): string =>
  [
    translate('webSearchToolIntro', { count: hits.length }),
    ...hits.map((hit, index) => `${index + 1}. ${hit.title}\n${hit.url}\n${clip(hit.snippet)}`),
  ].join('\n\n')

/**
 * 执行一次检索：请求里只声明服务端搜索工具，收集搜索结果块。
 * 拿不到结果时返回提示文本，由模型决定换关键词还是直接回答。
 */
export const runWebSearch = async ({
  apiKey,
  query,
  signal,
  onUsage,
}: WebSearchOptions): Promise<string> => {
  const keyword = query.trim()
  if (!keyword) {
    return translate('webSearchToolEmptyQuery')
  }
  const messages: MessageParam[] = [
    { role: 'user', content: `检索关键词：${keyword}\n最多返回 ${MAX_RESULTS} 条结果。` },
  ]
  const request: CreateMessageRequest = {
    model: 'deepseek-flash',
    system: SEARCH_SYSTEM,
    messages,
    thinking: { type: 'disabled' },
    tools: [{ type: 'deepseek_web_search', name: 'deepseek_web_search' }],
  }
  const hits: SearchHit[] = []
  const seen = new Set<string>()
  for await (const event of streamMessage(apiKey, request, signal)) {
    if (event.type === 'message_start' && event.message?.usage) {
      onUsage?.(event.message.usage)
      continue
    }
    if (event.type === 'message_delta' && event.usage) {
      onUsage?.(event.usage)
      continue
    }
    if (event.type !== 'content_block_start') {
      continue
    }
    const block = event.content_block
    if (block.type !== 'web_search_tool_result') {
      continue
    }
    for (const item of block.content) {
      if (item.type !== 'web_search_result' || !item.url || seen.has(item.url)) {
        continue
      }
      seen.add(item.url)
      hits.push({ title: item.title || item.url, url: item.url, snippet: item.snippet ?? '' })
      if (hits.length >= MAX_RESULTS) {
        break
      }
    }
    if (hits.length >= MAX_RESULTS) {
      break
    }
  }
  return hits.length > 0 ? format(hits) : translate('webSearchToolNoResult')
}

/** 工具结果：检索失败不中断回答，交给模型说明情况 */
export const searchToolResult = async (
  input: unknown,
  options: { apiKey: string; signal: AbortSignal; onUsage?: (usage: MessageUsage) => void }
): Promise<string> => {
  const query =
    input && typeof input === 'object' ? String((input as Record<string, unknown>).query ?? '') : ''
  try {
    return await runWebSearch({
      apiKey: options.apiKey,
      query,
      signal: options.signal,
      onUsage: options.onUsage,
    })
  } catch (error) {
    if (options.signal.aborted) {
      throw error
    }
    return translate('webSearchToolFailed')
  }
}
