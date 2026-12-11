import { create } from 'zustand'
import { translate, type TranslationKey } from '../../i18n/index.js'
import { request } from '../api/client.js'
import type { MessageUsage } from '../api/types.js'
import { DEFAULT_RELAY, relayUrl } from '../chat/relay.js'
import { runWebFetch } from '../chat/webFetch.js'
import { searchToolResult } from '../chat/webSearch.js'
import { onSettingsApplied } from '../settings.js'
import { noteSettingsChange } from '../sync/settingsSync.js'

/** 搜索源：一个来源只允许添加一次，添加后用它执行检索与读取 */
export const SEARCH_PROVIDERS = [
  'local',
  'deepseek',
  'zhipu',
  'dashscope',
  'tavily',
  'exa',
  'brave',
  'searxng',
] as const
export type SearchProvider = (typeof SEARCH_PROVIDERS)[number]

export type SearchPreset = {
  id: SearchProvider
  nameKey: TranslationKey
  hintKey: TranslationKey
  /** 预置接口地址；自建实例留空由用户填 */
  baseUrl: string
  /** 是否需要 API Key */
  needsKey: boolean
  /** 是否能按关键词检索；不能时只读取已知链接 */
  keyword: boolean
  /** 是否能按关键词搜图；没有图片接口的来源不能指派图片搜索 */
  image: boolean
}

export const SEARCH_PRESETS: SearchPreset[] = [
  {
    id: 'local',
    nameKey: 'settingsSearchLocal',
    hintKey: 'settingsSearchLocalHint',
    // 中转地址：默认用项目自建的 Worker，可换成自己的
    baseUrl: DEFAULT_RELAY,
    needsKey: false,
    keyword: true,
    image: false,
  },
  {
    id: 'deepseek',
    nameKey: 'settingsSearchDeepSeek',
    hintKey: 'settingsSearchDeepSeekHint',
    baseUrl: '',
    needsKey: true,
    keyword: true,
    image: false,
  },
  {
    id: 'zhipu',
    nameKey: 'settingsSearchZhipu',
    hintKey: 'settingsSearchZhipuHint',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    needsKey: true,
    keyword: true,
    image: false,
  },
  {
    id: 'dashscope',
    nameKey: 'settingsSearchDashscope',
    hintKey: 'settingsSearchDashscopeHint',
    baseUrl: '',
    needsKey: true,
    keyword: true,
    image: false,
  },
  {
    id: 'tavily',
    nameKey: 'settingsSearchTavily',
    hintKey: 'settingsSearchTavilyHint',
    baseUrl: 'https://api.tavily.com',
    needsKey: true,
    keyword: true,
    image: true,
  },
  {
    id: 'exa',
    nameKey: 'settingsSearchExa',
    hintKey: 'settingsSearchExaHint',
    baseUrl: 'https://api.exa.ai',
    needsKey: true,
    keyword: true,
    image: false,
  },
  {
    id: 'brave',
    nameKey: 'settingsSearchBrave',
    hintKey: 'settingsSearchBraveHint',
    baseUrl: 'https://api.search.brave.com/res/v1',
    needsKey: true,
    keyword: true,
    image: true,
  },
  {
    id: 'searxng',
    nameKey: 'settingsSearchSearxng',
    hintKey: 'settingsSearchSearxngHint',
    baseUrl: '',
    needsKey: false,
    keyword: true,
    image: true,
  },
]

export const findSearchPreset = (id: SearchProvider): SearchPreset | undefined =>
  SEARCH_PRESETS.find((item) => item.id === id)

export type SearchEntry = {
  /** 与来源同 id：同一来源只允许一条 */
  id: SearchProvider
  provider: SearchProvider
  name: string
  baseUrl: string
  /** 智谱的搜索引擎编码：search_std / search_pro / search_pro_sogou / search_pro_quark */
  engine?: string
  /** 阿里云百炼的检索模型 */
  model?: string
}

/** 复合搜索提供商（界面上叫「配置搜索提供商」）：把不同用途指派到不同搜索源 */
export const SEARCH_ROLES = ['keyword', 'fetch', 'image'] as const
export type SearchRole = (typeof SEARCH_ROLES)[number]
/** 用途 → 搜索源 id；缺省表示沿用当前搜索源 */
export type SearchRoles = Partial<Record<SearchRole, string>>

const STORE_KEY = 'chat-demo:spectrum-search'
const KEY_PREFIX = 'chat-demo:spectrum-search-key:'

type SearchState = {
  entries: SearchEntry[]
  activeId: string | null
  roles: SearchRoles
}

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  } catch {
    // 存储不可用时只在内存生效
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isSearchProvider = (value: unknown): value is SearchProvider =>
  typeof value === 'string' && (SEARCH_PROVIDERS as readonly string[]).includes(value)

const parseEntry = (value: unknown): SearchEntry | null => {
  if (!isRecord(value) || !isSearchProvider(value.provider)) {
    return null
  }
  const preset = findSearchPreset(value.provider)
  return {
    id: value.provider,
    provider: value.provider,
    name:
      typeof value.name === 'string' && value.name ? value.name : (preset?.id ?? value.provider),
    baseUrl: typeof value.baseUrl === 'string' ? value.baseUrl : (preset?.baseUrl ?? ''),
    ...(typeof value.engine === 'string' ? { engine: value.engine } : {}),
    ...(typeof value.model === 'string' ? { model: value.model } : {}),
  }
}

const load = (): SearchState => {
  const raw = read(STORE_KEY)
  if (!raw) {
    return { entries: [], activeId: null, roles: {} }
  }
  try {
    const value = JSON.parse(raw) as unknown
    if (!isRecord(value)) {
      return { entries: [], activeId: null, roles: {} }
    }
    const seen = new Set<string>()
    const entries = Array.isArray(value.entries)
      ? value.entries.flatMap((item) => {
          const parsed = parseEntry(item)
          if (!parsed || seen.has(parsed.id)) {
            return []
          }
          seen.add(parsed.id)
          return [parsed]
        })
      : []
    const activeId =
      typeof value.activeId === 'string' && entries.some((item) => item.id === value.activeId)
        ? value.activeId
        : (entries[0]?.id ?? null)
    // 指派的来源被删掉后按未指派处理
    const rawRoles = isRecord(value.roles) ? value.roles : {}
    const roles: SearchRoles = {}
    for (const role of SEARCH_ROLES) {
      const target = rawRoles[role]
      if (typeof target === 'string' && entries.some((item) => item.id === target)) {
        roles[role] = target
      }
    }
    return { entries, activeId, roles }
  } catch {
    return { entries: [], activeId: null, roles: {} }
  }
}

export const useSearch = create<SearchState>(load)

onSettingsApplied(() => useSearch.setState(load()))

const persist = () => {
  const { entries, activeId, roles } = useSearch.getState()
  write(STORE_KEY, JSON.stringify({ entries, activeId, roles }))
  noteSettingsChange()
}

export const searchKeyName = (id: string): string => `${KEY_PREFIX}${id}`

export const readSearchKey = (id: string): string => read(searchKeyName(id)) ?? ''

export const writeSearchKey = (id: string, apiKey: string): void => {
  write(searchKeyName(id), apiKey || null)
}

/** 按用途取搜索源：指派了就用指派的那条，否则沿用当前搜索源 */
export const searchFor = (role: SearchRole): { entry: SearchEntry; apiKey: string } | null => {
  const { entries, activeId, roles } = useSearch.getState()
  const id = roles[role]
  const entry =
    (id ? entries.find((item) => item.id === id) : undefined) ??
    entries.find((item) => item.id === activeId) ??
    entries[0]
  return entry ? { entry, apiKey: readSearchKey(entry.id) } : null
}

/** 指派用途对应的搜索源；传 null 表示取消指派，沿用当前搜索源 */
export const setSearchRole = (role: SearchRole, id: string | null): void => {
  useSearch.setState((state) => ({
    roles: {
      ...state.roles,
      [role]: id && state.entries.some((item) => item.id === id) ? id : undefined,
    },
  }))
  persist()
}

/** 当前搜索源是否能按关键词检索；本地抓取只能读链接 */
export const searchCanQuery = (): boolean => {
  const active = searchFor('keyword')
  if (!active) {
    return false
  }
  return findSearchPreset(active.entry.provider)?.keyword ?? false
}

/** 图片搜索是否可用：当前图片源必须有图片接口 */
export const searchCanImage = (): boolean => {
  const active = searchFor('image')
  if (!active) {
    return false
  }
  return findSearchPreset(active.entry.provider)?.image ?? false
}

export const addSearchProvider = (provider: SearchProvider, apiKey: string): string => {
  const preset = findSearchPreset(provider)
  if (!preset || useSearch.getState().entries.some((item) => item.id === provider)) {
    return ''
  }
  const entry: SearchEntry = {
    id: provider,
    provider,
    name: translate(preset.nameKey),
    baseUrl: preset.baseUrl,
    ...(provider === 'zhipu' ? { engine: 'search_pro' } : {}),
    ...(provider === 'dashscope' ? { model: 'qwen-plus' } : {}),
  }
  useSearch.setState((state) => ({
    entries: [...state.entries, entry],
    activeId: state.activeId ?? entry.id,
  }))
  if (apiKey) {
    writeSearchKey(entry.id, apiKey)
  }
  persist()
  return entry.id
}

export const updateSearch = (id: string, patch: Partial<Omit<SearchEntry, 'id'>>): void => {
  useSearch.setState((state) => ({
    entries: state.entries.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  }))
  persist()
}

export const removeSearch = (id: string): void => {
  const state = useSearch.getState()
  const entries = state.entries.filter((item) => item.id !== id)
  // 被删的来源不再保留任何用途指派
  const roles: SearchRoles = {}
  for (const role of SEARCH_ROLES) {
    const target = state.roles[role]
    if (target && target !== id) {
      roles[role] = target
    }
  }
  useSearch.setState({
    entries,
    activeId: state.activeId === id ? (entries[0]?.id ?? null) : state.activeId,
    roles,
  })
  write(searchKeyName(id), null)
  persist()
}

export const setActiveSearch = (id: string): void => {
  if (!useSearch.getState().entries.some((item) => item.id === id)) {
    return
  }
  useSearch.setState({ activeId: id })
  persist()
}

// ---------- 执行 ----------

const MAX_RESULTS = 8
const MAX_SNIPPET = 300
const MAX_CHARS = 6000

type SearchHit = { title: string; url: string; snippet: string }

const clip = (value: string, limit = MAX_SNIPPET): string =>
  value.length > limit ? `${value.slice(0, limit)}…` : value

const formatHits = (hits: SearchHit[]): string =>
  hits.length === 0
    ? translate('webSearchToolNoResult')
    : [
        translate('webSearchToolIntro', { count: hits.length }),
        ...hits.map(
          (hit, index) =>
            `${index + 1}. ${hit.title}\n${hit.url}\n${clip(hit.snippet.replace(/\s+/g, ' ').trim())}`
        ),
      ].join('\n\n')

const hitsOf = (value: unknown): SearchHit[] => {
  const list = isRecord(value) && Array.isArray(value.results) ? value.results : []
  return list.flatMap((item) => {
    if (!isRecord(item)) {
      return []
    }
    const url = typeof item.url === 'string' ? item.url : item.link
    if (typeof url !== 'string' || !url) {
      return []
    }
    const snippet = item.content ?? item.text ?? item.description ?? item.snippet ?? ''
    return [
      {
        title: typeof item.title === 'string' && item.title ? item.title : url,
        url,
        snippet: typeof snippet === 'string' ? snippet : '',
      },
    ]
  })
}

const trimBase = (value: string): string => value.replace(/\/+$/, '')

/** 本地检索：优先走同源转发取 Bing RSS，取不到再回退只读阅读器；不需要 Key */
const LOCAL_CACHE_TTL = 5 * 60_000
const LOCAL_CACHE_LIMIT = 20
const localCache = new Map<string, { at: number; hits: SearchHit[] }>()

const decodeEntities = (value: string): string =>
  value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')

const stripTags = (value: string): string => value.replace(/<[^>]+>/g, ' ')

/** 去掉重复与搜索站自己的链接 */
const cleanHits = (hits: SearchHit[]): SearchHit[] => {
  const seen = new Set<string>()
  return hits.filter((hit) => {
    if (!hit.url || seen.has(hit.url)) {
      return false
    }
    if (/(^|\.)bing\.com$|(^|\.)microsoft\.com$/i.test(new URL(hit.url).hostname)) {
      return false
    }
    seen.add(hit.url)
    return true
  })
}

/** 同源接口直接返回 RSS：item 里是标题、链接与带 HTML 的摘要 */
const parseBingXml = (xml: string): SearchHit[] => {
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  const hits = [...doc.querySelectorAll('item')].map((item) => ({
    title: decodeEntities(item.querySelector('title')?.textContent?.trim() ?? ''),
    url: decodeEntities(item.querySelector('link')?.textContent?.trim() ?? ''),
    snippet: decodeEntities(
      stripTags(item.querySelector('description')?.textContent?.trim() ?? '')
    ).trim(),
  }))
  return cleanHits(hits)
}

/** 阅读器把 RSS 转成 Markdown：每个结果是一条标题链接，下面是摘要、原文链接与时间 */
const parseBingMarkdown = (text: string): SearchHit[] => {
  const hits: SearchHit[] = []
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    const heading = /^#{2,4}\s*\[(.+?)\]\((https?:\/\/[^)\s]+)\)$/.exec(trimmed)
    if (heading) {
      hits.push({
        title: decodeEntities(heading[1]),
        url: decodeEntities(heading[2]),
        snippet: '',
      })
      continue
    }
    const current = hits[hits.length - 1]
    if (!current || current.snippet || !trimmed) {
      continue
    }
    // 摘要后面紧跟一条裸链接和发布时间，这两类不当作摘要
    if (/^\[?https?:\/\//.test(trimmed) || /^[A-Z][a-z]{2}, \d/.test(trimmed)) {
      continue
    }
    current.snippet = decodeEntities(trimmed)
  }
  return cleanHits(hits)
}

/** 取一份 RSS 并解析；地址不可用或返回网页时返回 null */
const fetchRss = async (url: string, signal: AbortSignal): Promise<SearchHit[] | null> => {
  const response = await fetch(url, {
    signal,
    headers: { Accept: 'application/rss+xml, application/xml' },
  })
  if (!response.ok) {
    return null
  }
  const text = await response.text()
  if (!text.includes('<rss') && !text.includes('<channel')) {
    return null
  }
  return parseBingXml(text)
}

/** 站点自己的转发接口，取不到（未部署或返回网页）时返回 null */
const fetchSameOriginRss = async (
  query: string,
  signal: AbortSignal
): Promise<SearchHit[] | null> => {
  try {
    return await fetchRss(`/localsearch?q=${query}&format=rss`, signal)
  } catch (error) {
    if (signal.aborted) {
      throw error
    }
    return null
  }
}

const localSearch = async (keyword: string, signal: AbortSignal): Promise<SearchHit[]> => {
  const key = keyword.trim()
  const cached = localCache.get(key)
  if (cached && Date.now() - cached.at < LOCAL_CACHE_TTL) {
    return cached.hits
  }
  const raw = key.slice(0, 200)
  const query = encodeURIComponent(raw)
  const remember = (hits: SearchHit[]): SearchHit[] => {
    localCache.set(key, { at: Date.now(), hits })
    if (localCache.size > LOCAL_CACHE_LIMIT) {
      const oldest = [...localCache.entries()].sort((a, b) => a[1].at - b[1].at)[0]
      localCache.delete(oldest[0])
    }
    return hits
  }
  // 先走中转：国内直连 Bing 与公共阅读器都不稳
  const relay = relayUrl({ q: raw, format: 'rss' })
  if (relay) {
    try {
      const hits = await fetchRss(relay, signal)
      if (hits && hits.length > 0) {
        return remember(hits.slice(0, MAX_RESULTS))
      }
    } catch (error) {
      if (signal.aborted) {
        throw error
      }
    }
  }
  const sameOrigin = await fetchSameOriginRss(query, signal)
  if (sameOrigin && sameOrigin.length > 0) {
    return remember(sameOrigin.slice(0, MAX_RESULTS))
  }
  const target = `https://www.bing.com/search?q=${query}&format=rss`
  const response = await fetch(`https://r.jina.ai/${target}`, {
    signal,
    headers: { Accept: 'text/plain' },
  })
  if (!response.ok) {
    throw new Error(`local search ${response.status}`)
  }
  const text = (await response.text()).trim()
  // 阅读器报错时返回 JSON，不当作检索结果
  if (!text || text.startsWith('{')) {
    throw new Error('local search unavailable')
  }
  return remember(parseBingMarkdown(text).slice(0, MAX_RESULTS))
}

/** 阿里云百炼没有独立的检索接口：走 Anthropic 兼容的 Messages 接口，用服务端工具检索与抓取 */
const dashscopeCall = async (
  entry: SearchEntry,
  apiKey: string,
  prompt: string,
  tools: { type: string; name: string; max_uses: number }[],
  signal: AbortSignal
): Promise<{ blocks: unknown[]; text: string }> => {
  const response = await request(`${trimBase(entry.baseUrl)}/apps/anthropic/v1/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: entry.model || 'qwen-plus',
      max_tokens: 2048,
      messages: [{ role: 'user', content: prompt }],
      tools,
    }),
    signal,
  })
  const body = (await response.json()) as unknown
  const blocks = isRecord(body) && Array.isArray(body.content) ? body.content : []
  const text = blocks
    .flatMap((block) =>
      isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? [block.text] : []
    )
    .join('\n')
  return { blocks, text }
}

/** 各来源的关键词检索；本地抓取没有检索接口，返回提示 */
const providerSearch = async (
  provider: SearchProvider,
  entry: SearchEntry,
  apiKey: string,
  query: string,
  signal: AbortSignal
): Promise<string> => {
  const keyword = query.trim()
  if (!keyword) {
    return translate('webSearchToolEmptyQuery')
  }
  const base = trimBase(entry.baseUrl)
  if (provider === 'local') {
    return formatHits(await localSearch(keyword, signal))
  }
  if (provider === 'dashscope') {
    if (!base) {
      return translate('webSearchToolNoBase')
    }
    const { blocks } = await dashscopeCall(
      entry,
      apiKey,
      `检索关键词：${keyword}\n只做联网检索，不要回答问题。`,
      [{ type: 'web_search_20250305', name: 'web_search', max_uses: 1 }],
      signal
    )
    const found = blocks.flatMap((block) =>
      isRecord(block) && block.type === 'web_search_tool_result' && Array.isArray(block.content)
        ? block.content
        : []
    )
    return formatHits(hitsOf({ results: found }))
  }
  if (provider === 'zhipu') {
    const response = await request(`${base}/web_search`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        search_query: keyword.slice(0, 70),
        search_engine: entry.engine || 'search_pro',
        search_intent: false,
        count: MAX_RESULTS,
        content_size: 'medium',
      }),
      signal,
    })
    const body = (await response.json()) as unknown
    const list = isRecord(body) && Array.isArray(body.search_result) ? body.search_result : []
    return formatHits(hitsOf({ results: list }))
  }
  if (provider === 'tavily') {
    const response = await request(`${base}/search`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query: keyword, max_results: MAX_RESULTS }),
      signal,
    })
    return formatHits(hitsOf(await response.json()))
  }
  if (provider === 'exa') {
    const response = await request(`${base}/search`, {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: keyword,
        numResults: MAX_RESULTS,
        contents: { text: { maxCharacters: MAX_SNIPPET } },
      }),
      signal,
    })
    return formatHits(hitsOf(await response.json()))
  }
  if (provider === 'brave') {
    const response = await request(
      `${base}/web/search?q=${encodeURIComponent(keyword)}&count=${MAX_RESULTS}`,
      {
        method: 'GET',
        headers: { Accept: 'application/json', 'X-Subscription-Token': apiKey },
        signal,
      }
    )
    const body = (await response.json()) as unknown
    const web = isRecord(body) ? body.web : undefined
    return formatHits(hitsOf(web))
  }
  if (provider === 'searxng') {
    const response = await request(`${base}/search?q=${encodeURIComponent(keyword)}&format=json`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    })
    return formatHits(hitsOf(await response.json()))
  }
  return translate('webSearchToolLocalNoQuery')
}

/**
 * 检索工具的统一入口：按「关键词检索」指派的搜索源执行，失败不中断回答。
 * 没有配置搜索源时沿用内置 DeepSeek 检索（只有原生模型会走到这里）。
 */
export const runSearchTool = async (
  query: string,
  options: {
    /** 内置 DeepSeek Key，作为 DeepSeek 来源未单独填 Key 时的回退 */
    fallbackKey: string
    signal: AbortSignal
    onUsage?: (usage: MessageUsage) => void
  }
): Promise<string> => {
  const active = searchFor('keyword')
  if (!active || active.entry.provider === 'deepseek') {
    return searchToolResult(
      { query },
      {
        apiKey: active?.apiKey || options.fallbackKey,
        signal: options.signal,
        onUsage: options.onUsage,
      }
    )
  }
  try {
    return await providerSearch(
      active.entry.provider,
      active.entry,
      active.apiKey,
      query,
      options.signal
    )
  } catch (error) {
    if (options.signal.aborted) {
      throw error
    }
    return translate('webSearchToolFailed')
  }
}

/** 各来源自己的正文抓取接口，没有抓取接口的来源走通用正文提取 */
const providerFetch = async (
  provider: SearchProvider,
  entry: SearchEntry,
  apiKey: string,
  url: string,
  signal: AbortSignal
): Promise<string> => {
  const base = trimBase(entry.baseUrl)
  if (provider === 'zhipu') {
    const response = await request(`${base}/reader`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url,
        return_format: 'text',
        retain_images: false,
        with_links_summary: false,
      }),
      signal,
    })
    const body = (await response.json()) as unknown
    const result = isRecord(body) ? body.reader_result : undefined
    const content = isRecord(result) ? result.content : undefined
    if (typeof content === 'string' && content.trim()) {
      return clip(content.trim(), MAX_CHARS)
    }
    return '读取失败：页面没有可提取的正文。'
  }
  if (provider === 'dashscope') {
    if (!base) {
      return translate('webSearchToolNoBase')
    }
    const { blocks, text } = await dashscopeCall(
      entry,
      apiKey,
      `请打开并读取这个网址的正文，原样返回主要内容，不要总结：${url}`,
      [
        { type: 'web_search_20250305', name: 'web_search', max_uses: 1 },
        { type: 'web_fetch_20250910', name: 'web_fetch', max_uses: 1 },
      ],
      signal
    )
    const fetched = blocks
      .flatMap((block) =>
        isRecord(block) && block.type === 'web_fetch_tool_result' && Array.isArray(block.content)
          ? block.content
          : []
      )
      .flatMap((item) => (isRecord(item) && typeof item.text === 'string' ? [item.text] : []))
      .join('\n')
    const content = (fetched || text).trim()
    return content ? clip(content, MAX_CHARS) : '读取失败：页面没有可提取的正文。'
  }
  if (provider === 'tavily') {
    const response = await request(`${base}/extract`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: [url] }),
      signal,
    })
    const body = (await response.json()) as unknown
    const results = isRecord(body) && Array.isArray(body.results) ? body.results : []
    const first = results[0]
    const content = isRecord(first) ? first.raw_content : undefined
    if (typeof content === 'string' && content.trim()) {
      return clip(content.trim(), MAX_CHARS)
    }
    return '读取失败：页面没有可提取的正文。'
  }
  if (provider === 'exa') {
    const response = await request(`${base}/contents`, {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: [url], text: { maxCharacters: MAX_CHARS } }),
      signal,
    })
    const body = (await response.json()) as unknown
    const results = isRecord(body) && Array.isArray(body.results) ? body.results : []
    const first = results[0]
    const content = isRecord(first) ? first.text : undefined
    if (typeof content === 'string' && content.trim()) {
      return clip(content.trim(), MAX_CHARS)
    }
    return '读取失败：页面没有可提取的正文。'
  }
  return runWebFetch(url, signal)
}

/** 读取网页正文的统一入口：按「网页抓取」指派的搜索源选择抓取方式，失败返回提示 */
export const runFetchTool = async (url: string, signal: AbortSignal): Promise<string> => {
  const active = searchFor('fetch')
  if (!active || active.entry.provider === 'local' || active.entry.provider === 'deepseek') {
    return runWebFetch(url, signal)
  }
  try {
    return await providerFetch(active.entry.provider, active.entry, active.apiKey, url, signal)
  } catch (error) {
    if (signal.aborted) {
      throw error
    }
    return `读取失败：${error instanceof Error ? error.message : String(error)}`
  }
}

// ---------- 图片检索 ----------

type ImageHit = { title: string; image: string; page: string }

const formatImages = (hits: ImageHit[]): string =>
  hits.length === 0
    ? translate('imageSearchToolNoResult')
    : [
        translate('imageSearchToolIntro', { count: hits.length }),
        ...hits.map(
          (hit, index) => `${index + 1}. ${hit.title}\n图片：${hit.image}\n来源：${hit.page}`
        ),
      ].join('\n\n')

/** 各来源的图片检索；只有 SearXNG、Brave、Tavily 提供图片接口 */
const providerImageSearch = async (
  provider: SearchProvider,
  entry: SearchEntry,
  apiKey: string,
  query: string,
  signal: AbortSignal
): Promise<string> => {
  const keyword = query.trim()
  const base = trimBase(entry.baseUrl)
  if (provider === 'searxng') {
    const response = await request(
      `${base}/search?q=${encodeURIComponent(keyword)}&format=json&categories=images`,
      { method: 'GET', headers: { Accept: 'application/json' }, signal }
    )
    const body = (await response.json()) as unknown
    const list = isRecord(body) && Array.isArray(body.results) ? body.results : []
    const hits = list.flatMap((item) => {
      if (!isRecord(item) || typeof item.img_src !== 'string' || !item.img_src) {
        return []
      }
      return [
        {
          title: typeof item.title === 'string' && item.title ? item.title : item.img_src,
          image: item.img_src,
          page: typeof item.url === 'string' ? item.url : '',
        },
      ]
    })
    return formatImages(hits.slice(0, MAX_RESULTS))
  }
  if (provider === 'brave') {
    const response = await request(
      `${base}/images/search?q=${encodeURIComponent(keyword)}&count=${MAX_RESULTS}`,
      {
        method: 'GET',
        headers: { Accept: 'application/json', 'X-Subscription-Token': apiKey },
        signal,
      }
    )
    const body = (await response.json()) as unknown
    const list = isRecord(body) && Array.isArray(body.results) ? body.results : []
    const hits = list.flatMap((item) => {
      if (!isRecord(item)) {
        return []
      }
      const properties = isRecord(item.properties) ? item.properties : {}
      const image = typeof properties.url === 'string' ? properties.url : ''
      if (!image) {
        return []
      }
      return [
        {
          title: typeof item.title === 'string' && item.title ? item.title : image,
          image,
          page: typeof item.url === 'string' ? item.url : '',
        },
      ]
    })
    return formatImages(hits.slice(0, MAX_RESULTS))
  }
  if (provider === 'tavily') {
    const response = await request(`${base}/search`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: keyword, max_results: MAX_RESULTS, include_images: true }),
      signal,
    })
    const body = (await response.json()) as unknown
    const list = isRecord(body) && Array.isArray(body.images) ? body.images : []
    // images 可以是直链数组，也可以是 {url, description}
    const hits = list.flatMap((item) =>
      typeof item === 'string'
        ? [{ title: item, image: item, page: '' }]
        : isRecord(item) && typeof item.url === 'string'
          ? [
              {
                title:
                  typeof item.description === 'string' && item.description
                    ? item.description
                    : item.url,
                image: item.url,
                page: '',
              },
            ]
          : []
    )
    return formatImages(hits.slice(0, MAX_RESULTS))
  }
  return translate('imageSearchToolUnsupported')
}

/** 图片检索的统一入口：按「图片搜索」指派的搜索源取图片直链 */
export const runImageSearchTool = async (query: string, signal: AbortSignal): Promise<string> => {
  const keyword = query.trim()
  if (!keyword) {
    return translate('imageSearchToolEmptyQuery')
  }
  const active = searchFor('image')
  if (!active || !searchCanImage()) {
    return translate('imageSearchToolUnsupported')
  }
  try {
    return await providerImageSearch(
      active.entry.provider,
      active.entry,
      active.apiKey,
      keyword,
      signal
    )
  } catch (error) {
    if (signal.aborted) {
      throw error
    }
    return translate('imageSearchToolFailed')
  }
}
