import { loadAllSessions } from './db.js'
import { useChatStore } from './store.js'
import { toSessionSummary, type Message, type Session, type SessionSummary } from './types.js'

/** 命中消息的最小片段长度；前后各留一点上下文 */
const SNIPPET_LEAD = 28
const SNIPPET_TAIL = 70
/** 每个会话最多展示的命中消息数 */
const HITS_PER_SESSION = 3
/** 每批处理的会话数，批间让出主线程，避免长列表搜索卡住输入 */
const SESSIONS_PER_BATCH = 25
/** 单次搜索最多返回的会话数，控制渲染开销 */
const MAX_RESULTS = 50
/** 会话数据的短时缓存，连续输入时不必重复读取 IndexedDB */
const SESSIONS_CACHE_TTL = 3000

export type ConversationSearchHit = {
  messageId: string
  role: 'user' | 'assistant'
  snippet: string
}

export type ConversationSearchResult = {
  session: SessionSummary
  titleMatch: boolean
  hits: ConversationSearchHit[]
}

/** 搜索结果只关注正文，不把思考内容算进去 */
const messageText = (message: Message) => {
  if (message.role === 'user') {
    return message.content
  }
  return message.blocks
    .map((block) => (block.type === 'text' && !block.isTemplate ? block.text : ''))
    .join('\n')
}

const flatten = (text: string) => text.replace(/\s+/g, ' ').trim()

const snippetAround = (text: string, query: string) => {
  const flat = flatten(text)
  const index = flat.toLowerCase().indexOf(query)
  if (index < 0) {
    return null
  }
  const start = Math.max(0, index - SNIPPET_LEAD)
  const end = Math.min(flat.length, index + query.length + SNIPPET_TAIL)
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}

const matchSessions = (sessions: Session[], query: string): ConversationSearchResult[] => {
  const results: ConversationSearchResult[] = []
  for (const session of sessions) {
    const title = session.title || ''
    const titleMatch = title.toLowerCase().includes(query)
    const hits: ConversationSearchHit[] = []
    for (const message of session.messages) {
      const snippet = snippetAround(messageText(message), query)
      if (snippet) {
        hits.push({ messageId: message.id, role: message.role, snippet })
        if (hits.length >= HITS_PER_SESSION) {
          break
        }
      }
    }
    if (titleMatch || hits.length > 0) {
      results.push({ session: toSessionSummary(session), titleMatch, hits })
    }
  }
  return results
}

const yieldToMain = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

const abortError = () => new DOMException('The operation was aborted.', 'AbortError')

/** 读取全部会话（含内存中最新未落盘的内容），按更新时间倒序 */
const loadSearchSessions = async (): Promise<Session[]> => {
  const stored = await loadAllSessions()
  const cache = useChatStore.getState().sessionCache
  const merged = new Map(stored.map((session) => [session.id, session]))
  for (const [id, session] of Object.entries(cache)) {
    merged.set(id, session)
  }
  return [...merged.values()].sort(
    (a, b) => (b.activityAt ?? b.updatedAt) - (a.activityAt ?? a.updatedAt)
  )
}

let sessionsCache: { at: number; sessions: Session[] } | null = null

/** 每次打开搜索面板时丢弃缓存，确保能看到最新对话 */
export const invalidateSearchCache = () => {
  sessionsCache = null
}

const getSearchSessions = async () => {
  if (sessionsCache && Date.now() - sessionsCache.at < SESSIONS_CACHE_TTL) {
    return sessionsCache.sessions
  }
  const sessions = await loadSearchSessions()
  sessionsCache = { at: Date.now(), sessions }
  return sessions
}

/**
 * 会话搜索接口（无后端时的本地实现）：异步返回结果，支持 AbortSignal 取消。
 * 搜索过程分批让出主线程，长会话列表也不会阻塞输入；接入后端时替换数据读取即可。
 */
export const searchConversations = async (
  keyword: string,
  signal?: AbortSignal
): Promise<ConversationSearchResult[]> => {
  const query = keyword.trim().toLowerCase()
  if (!query) {
    return []
  }
  const sessions = await getSearchSessions()
  if (signal?.aborted) {
    throw abortError()
  }
  const results: ConversationSearchResult[] = []
  for (let start = 0; start < sessions.length; start += SESSIONS_PER_BATCH) {
    results.push(...matchSessions(sessions.slice(start, start + SESSIONS_PER_BATCH), query))
    if (results.length >= MAX_RESULTS) {
      return results.slice(0, MAX_RESULTS)
    }
    if (start + SESSIONS_PER_BATCH < sessions.length) {
      await yieldToMain()
      if (signal?.aborted) {
        throw abortError()
      }
    }
  }
  return results
}
