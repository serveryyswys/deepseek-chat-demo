import { create } from 'zustand'
import { getAbortReason, throwIfAborted } from '../../utils/abort.js'
import { createId } from '../../utils/id.js'
import { showToast } from '../../components/base/toastState.js'
import { translate } from '../../i18n/index.js'
import { ApiError, streamMessage } from '../api/client.js'
import type { ChatModel, CreateMessageRequest, MessageParam, MessageUsage } from '../api/types.js'
import { markBalanceInsufficient, refreshBalance } from '../balance.js'
import { addUsage, mergeUsage, sumUsage } from '../budget.js'
import {
  classifyApiError,
  extractFileIds,
  getFileErrorCode,
  isRetryableApiError,
} from '../api/errors.js'
import {
  cancelUpload,
  checkImageFileIds,
  describeUploadError,
  uploadAttachment,
  useUploads,
} from '../attachments.js'
import { customPromptSuffix, modelParams, safetyCheckParam, useSettings } from '../settings.js'
import type { SearchMode } from '../settings.js'
import { appendBranch, getVisibleMessages, normalizeSession, selectVersion } from './branches.js'
import * as db from './db.js'
import {
  clearAllDrafts,
  clearDraft,
  clearSentDraft,
  getDraft,
  prepareDraftMessage,
} from './drafts.js'
import { createLatestReminder } from './latestReminder.js'
import {
  applyEvent,
  canContinueReply,
  getContextRounds,
  getReplyText,
  settleReply,
  toRequestMessages,
  toTextRoundMessages,
  toToolRoundMessages,
} from './reply.js'
import { requestSuggestions } from './suggestions.js'
import { buildFileExcerpts } from './fileExcerpts.js'
import { collectTextFiles, FILE_TOOLS, runFileTool, SUBAGENT_TOOL } from './fileTools.js'
import {
  EDIT_TOOL,
  IMAGE_TOOL,
  READ_TOOL,
  imageGenReady,
  runImageTool,
  runReadImageTool,
} from './imageGen.js'
import { CURSOR_TOOL_NAME, runCursorTool } from './cursor.js'
import { pickSubagentFiles, runSubagent } from './subagent.js'
import { searchToolResult, WEB_SEARCH_TOOL } from './webSearch.js'
import {
  buildToolProtocol,
  deniesToolAbility,
  formatToolResults,
  parseTextToolCalls,
  stripTextToolCalls,
} from './textAgent.js'
import {
  toSessionSummary,
  type AssistantMessage,
  type FileAttachment,
  type Message,
  type Session,
  type SessionSummary,
  type UserMessage,
} from './types.js'

/** deepseek-flash 同时支持深度思考与图片输入 */
const MODEL: ChatModel = 'deepseek-flash'
/** 所有生成请求统一携带的助手身份说明 */
const SYSTEM_PROMPT = '该助手为DeepSeek，由深度求索公司创造。'
/** 保留最近打开的详情；当前会话、生成中及尚未成功保存的会话不淘汰。 */
const SESSION_CACHE_LIMIT = 5
/** 服务端判定 file_id 失效后，重新补传并重发的最多次数（不含首次请求） */
const FILE_RETRY_LIMIT = 2
/** 退避基数，第 n 次重试等待 2^n 倍；连续失败达到上限就放弃，把原始报错展示出来 */
const FILE_RETRY_BASE_DELAY = 1000
/** 服务端拒绝 reasoning_effort 后本会话不再携带，避免每次请求都白跑一次 */
let effortUnsupported = false
/** 精细阅读单轮最多执行多少次工具往返，避免模型反复读取不收敛 */
const MAX_TOOL_ROUNDS = 20
/** 页面在后台时提交流式内容的间隔：后台没有动画帧，逐 token 渲染会在切回时集中补算 */
const HIDDEN_FLUSH_MS = 100

/**
 * 阅读链接始终开启，智能搜索开关控制是否另行声明搜索工具（含边想边搜）。
 * webSearch 为真时额外声明客户端的 web_search 函数工具（标准 / 严格模式）。
 */
const serverTools = (
  search: boolean,
  webSearch = false,
  fileTools = false,
  subagents = false,
  images = false,
  edits = false,
  reads = false
): NonNullable<CreateMessageRequest['tools']> => {
  // 客户端工具只能与 deepseek_web_search 一起声明，且必须开启思考
  if (fileTools || subagents || images || edits || reads || webSearch) {
    return [
      { type: 'deepseek_web_search', name: 'deepseek_web_search' },
      ...(webSearch ? [{ ...WEB_SEARCH_TOOL }] : []),
      ...(fileTools ? FILE_TOOLS.map((tool) => ({ ...tool })) : []),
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

/** 扩展关闭时保持原语义：输入框的智能搜索开关决定是否声明搜索工具 */
const resolveSearchMode = (state: {
  betterSearchEnabled: boolean
  searchMode: SearchMode
  search: boolean
}): SearchMode => {
  if (state.betterSearchEnabled) {
    return state.searchMode
  }
  return state.search ? 'smart' : 'off'
}

/** 严格模式要求本轮至少检索一次，客户端据此追加要求并校验结果 */
const SEARCH_STRICT_PROMPT =
  '本轮必须先完成一次联网检索：调用 web_search 工具（关闭深度思考时输出 <calltool name="web_search">{"query":"关键词"}</calltool>）拿到结果，再给出回答。'
const SEARCH_STANDARD_PROMPT =
  '需要外部事实、时效信息或来源时，调用 web_search 工具检索后再回答，不要凭记忆编造来源。'

/** 允许自动补标题的请求；手动重命名后取消本轮标题写入，包含主动清空标题的情况。 */
const titleRequests = new Set<AbortController>()

type ChatState = {
  ready: boolean
  initError: boolean
  /** 历史导入或全部删除期间锁定交互，提交成功前仍展示原有记录。 */
  importingHistory: boolean
  /** 仅列表元数据，按 updatedAt 降序；流式消息更新不会改变此数组。 */
  sessions: SessionSummary[]
  sessionCache: Record<string, Session>
  sessionLoadErrors: Record<string, boolean>
  sessionSaveErrors: Record<string, boolean>
  /** null 表示新对话（欢迎页） */
  activeId: string | null
  /** 正在生成回复的会话 */
  streaming: Record<string, AbortController>
}

export const useChatStore = create<ChatState>(() => ({
  ready: false,
  initError: false,
  importingHistory: false,
  sessions: [],
  sessionCache: {},
  sessionLoadErrors: {},
  sessionSaveErrors: {},
  activeId: null,
  streaming: {},
}))

const { getState: get, setState: set } = useChatStore

const sortSessions = (sessions: SessionSummary[]) =>
  [...sessions].sort((a, b) => (b.activityAt ?? b.updatedAt) - (a.activityAt ?? a.updatedAt))

const getSession = (id: string) => {
  const cache = get().sessionCache
  return Object.hasOwn(cache, id) ? cache[id] : undefined
}

const getStreamController = (id: string) => {
  const streams = get().streaming
  return Object.hasOwn(streams, id) ? streams[id] : undefined
}

const sameSummary = (a: SessionSummary, b: SessionSummary) =>
  a.title === b.title &&
  a.createdAt === b.createdAt &&
  a.updatedAt === b.updatedAt &&
  a.activityAt === b.activityAt &&
  !!a.pinned === !!b.pinned

const sessionAccess = new Map<string, number>()
const unsavedSessions = new Set<string>()
/** 保存失败时保留原件，重试成功后才释放。 */
const pendingFiles = new Map<string, db.StoredFile[]>()
const deletingSessions = new Set<string>()
const deletionTasks = new Set<Promise<boolean>>()
const streamFlushes = new Map<string, () => void>()
let accessSequence = 0
let historyEpoch = 0
let initTask: Promise<void> | undefined
const sessionLoads = new Map<string, { promise: Promise<void> }>()

const touchSession = (id: string) => sessionAccess.set(id, ++accessSequence)

const trimSessionCache = () => {
  const state = get()
  const ids = Object.keys(state.sessionCache)
  if (ids.length <= SESSION_CACHE_LIMIT) {
    return
  }
  const removable = ids
    .filter(
      (id) =>
        id !== state.activeId &&
        !Object.hasOwn(state.streaming, id) &&
        !unsavedSessions.has(id) &&
        !deletingSessions.has(id)
    )
    .sort((a, b) => (sessionAccess.get(a) ?? 0) - (sessionAccess.get(b) ?? 0))
  const evicted = new Set(removable.slice(0, ids.length - SESSION_CACHE_LIMIT))
  for (const id of evicted) {
    sessionAccess.delete(id)
  }
  if (evicted.size > 0) {
    set({
      sessionCache: Object.fromEntries(
        Object.entries(state.sessionCache).filter(([id]) => !evicted.has(id))
      ),
    })
  }
}

const updateSession = (id: string, update: (session: Session) => Session) =>
  set((state) => {
    const previous = Object.hasOwn(state.sessionCache, id) ? state.sessionCache[id] : undefined
    if (!previous) {
      return state
    }
    const session = update(previous)
    if (session === previous) {
      return state
    }
    return {
      sessionCache: { ...state.sessionCache, [id]: session },
      sessions: sameSummary(previous, session)
        ? state.sessions
        : sortSessions(
            state.sessions.map((summary) =>
              summary.id === id ? toSessionSummary(session) : summary
            )
          ),
    }
  })

const updateReply = (sessionId: string, reply: AssistantMessage) =>
  updateSession(sessionId, (session) => ({
    ...session,
    messages: session.messages.map((message) =>
      message.id === reply.id
        ? { ...reply, parentId: message.parentId, selectedChildId: message.selectedChildId }
        : message
    ),
  }))

const persist = (sessionId: string) => {
  const session = getSession(sessionId)
  if (session) {
    unsavedSessions.add(sessionId)
    if (deletingSessions.has(sessionId)) {
      return
    }
    const epoch = historyEpoch
    const files = pendingFiles.get(sessionId)
    void db
      .saveSession(session, files)
      .then(() => {
        if (epoch !== historyEpoch || !getSession(sessionId)) {
          return
        }
        if (pendingFiles.get(sessionId) === files) {
          pendingFiles.delete(sessionId)
        }
        if (getSession(sessionId) === session) {
          unsavedSessions.delete(sessionId)
          set((state) => ({
            sessionSaveErrors: Object.fromEntries(
              Object.entries(state.sessionSaveErrors).filter(([id]) => id !== sessionId)
            ),
          }))
          trimSessionCache()
        }
      })
      .catch((error: unknown) => {
        db.reportStorageError('save session')(error)
        if (epoch === historyEpoch && getSession(sessionId)) {
          set((state) => ({
            sessionSaveErrors: { ...state.sessionSaveErrors, [sessionId]: true },
          }))
        }
      })
  }
}

export const retrySaveSessions = () => {
  if (!get().importingHistory) {
    unsavedSessions.forEach(persist)
  }
}

/** 离开前先合并尚未绘制的增量；隐藏期间浏览器可能暂停动画帧。 */
export const bindChatPersistence = () => {
  const save = () => {
    if (get().importingHistory) {
      return
    }
    for (const [id, flush] of streamFlushes) {
      flush()
      persist(id)
    }
    for (const id of unsavedSessions) {
      if (!streamFlushes.has(id)) {
        persist(id)
      }
    }
  }
  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      save()
    }
  }
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('pagehide', save)
  return () => {
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('pagehide', save)
  }
}

/** 猜你想问只喂最近几轮、每段截断，避免把整段会话发给模型 */
const SUGGESTION_TURNS = 4
const SUGGESTION_CHARS = 500

const suggestionContext = (session: Session): string =>
  getVisibleMessages(session)
    .slice(-SUGGESTION_TURNS)
    .map((message) => ({
      role: message.role === 'user' ? '用户' : '助手',
      text: (message.role === 'user'
        ? message.content
        : message.blocks.map((block) => (block.type === 'text' ? block.text : '')).join('\n')
      )
        .trim()
        .slice(0, SUGGESTION_CHARS),
    }))
    .filter((item) => item.text.length > 0)
    .map((item) => `${item.role}：${item.text}`)
    .join('\n\n')

/** 按当前开关创建回复：深度思考对应 thinking，搜索模式决定是否声明搜索工具。 */
const createReply = (): AssistantMessage => {
  const settings = useSettings.getState()
  const { thinking, model, extensionsEnabled, cursorEnabled } = settings
  // 光标只受自身开关约束；关闭模型选择器时请求模型固定为 MODEL，条件依然成立
  const cursor = cursorEnabled && model === MODEL && !thinking
  return {
    id: createId(),
    role: 'assistant',
    createdAt: Date.now(),
    // 扩展关闭时保持官方原设定：固定 deepseek-flash
    model: extensionsEnabled ? model : MODEL,
    thinking,
    search: resolveSearchMode(settings) !== 'off',
    // 本轮启用光标时正文从一开始就走光标渲染，避免指令到达后组件重建、打字机中断
    ...(cursor ? { cursor } : {}),
    prefix: true,
    status: 'pending',
    blocks: [],
  }
}

/** 仍在生成中的回复（页面关闭或导出时未结束）按「已停止」处理 */
const settleInterrupted = (session: Session): Session => {
  if (
    !session.messages.some(
      (m) => m.role === 'assistant' && (m.status === 'pending' || m.status === 'streaming')
    )
  ) {
    return session
  }
  return {
    ...session,
    messages: session.messages.map((m) =>
      m.role === 'assistant' && (m.status === 'pending' || m.status === 'streaming')
        ? settleReply(m, 'stopped', session.updatedAt)
        : m
    ),
  }
}

export const initChat = (): Promise<void> => {
  if (get().ready) {
    return Promise.resolve()
  }
  if (initTask) {
    return initTask
  }
  const epoch = historyEpoch
  set({ initError: false })
  initTask = (async () => {
    try {
      const summaries = await db.loadSessionSummaries()
      if (epoch === historyEpoch) {
        set({ ready: true, sessions: sortSessions(summaries) })
      }
    } catch (error) {
      if (epoch === historyEpoch) {
        set({ initError: true })
        db.reportStorageError('read local sessions')(error)
      }
    } finally {
      if (epoch === historyEpoch) {
        initTask = undefined
      }
    }
  })()
  return initTask
}

/**
 * 协同存储拉取后刷新列表与已打开的会话：
 * 正在流式输出的会话保持不动，避免覆盖正在生成的回答。
 */
export const refreshAfterSync = async (): Promise<void> => {
  const summaries = await db.loadSessionSummaries()
  const state = useChatStore.getState()
  const sessionCache: Record<string, Session> = {}
  const removed = new Set<string>()
  for (const id of Object.keys(state.sessionCache)) {
    if (state.streaming[id]) {
      sessionCache[id] = state.sessionCache[id]
      continue
    }
    const session = await db.loadSession(id)
    if (session) {
      sessionCache[id] = session
    } else {
      removed.add(id)
    }
  }
  useChatStore.setState({
    sessions: sortSessions(summaries),
    sessionCache,
    activeId: state.activeId !== null && removed.has(state.activeId) ? null : state.activeId,
  })
}

/** 同一会话合并并发读取；切换只改变 activeId，旧请求不会把界面切回去。 */
const ensureSessionLoaded = (id: string): Promise<void> => {
  if (getSession(id)) {
    return Promise.resolve()
  }
  const pending = sessionLoads.get(id)
  if (pending) {
    return pending.promise
  }
  const epoch = historyEpoch
  set((state) => ({ sessionLoadErrors: { ...state.sessionLoadErrors, [id]: false } }))
  const load = { promise: Promise.resolve() }
  sessionLoads.set(id, load)
  load.promise = (async () => {
    try {
      const stored = await db.loadSession(id)
      if (epoch !== historyEpoch || sessionLoads.get(id) !== load) {
        return
      }
      const summary = get().sessions.find((session) => session.id === id)
      if (!summary) {
        return
      }
      if (!stored) {
        throw new Error(`Session ${id} is missing from local storage`)
      }
      const settled = settleInterrupted(normalizeSession(stored))
      // 读取期间可能已在列表重命名，保留最新元数据，不能让旧读取覆盖它。
      const session = sameSummary(settled, summary) ? settled : { ...settled, ...summary }
      touchSession(id)
      set((state) => ({ sessionCache: { ...state.sessionCache, [id]: session } }))
      if (session !== stored) {
        persist(id)
      }
      trimSessionCache()
    } catch (error) {
      if (epoch === historyEpoch && sessionLoads.get(id) === load) {
        set((state) => ({ sessionLoadErrors: { ...state.sessionLoadErrors, [id]: true } }))
        db.reportStorageError('read session')(error)
      }
    } finally {
      if (sessionLoads.get(id) === load) {
        sessionLoads.delete(id)
      }
    }
  })()
  return load.promise
}

/** 等所有回复的收尾（落盘）完成 */
const waitForIdle = (sessionId?: string) =>
  new Promise<void>((resolve) => {
    const isIdle = (state: ChatState) =>
      sessionId === undefined
        ? Object.keys(state.streaming).length === 0
        : !Object.hasOwn(state.streaming, sessionId)
    if (isIdle(get())) {
      resolve()
      return
    }
    const unsubscribe = useChatStore.subscribe((state) => {
      if (isIdle(state)) {
        unsubscribe()
        resolve()
      }
    })
  })

/**
 * 替换历史对话：先写入暂存，成功后原子替换旧记录；写入为空即删除全部会话与附件。
 * 期间停止生成并禁止修改会话；失败时清除暂存，保留原有记录。
 */
export const replaceHistory = async (write: () => Promise<void>): Promise<number> => {
  if (get().importingHistory) {
    throw new Error('History replacement is already in progress')
  }
  set({ importingHistory: true })
  try {
    for (const controller of Object.values(get().streaming)) {
      controller.abort()
    }
    // 已开始的单条删除先同步到内存，避免本次替换失败后列表残留已被删除的记录。
    await Promise.all(deletionTasks)
    historyEpoch += 1
    initTask = undefined
    sessionLoads.clear()
    await waitForIdle()
    await db.clearStaging()
    let summaries: SessionSummary[]
    try {
      await write()
      summaries = await db.commitStaging()
    } catch (error) {
      await db.clearStaging().catch(db.reportStorageError('clear unfinished history replacement'))
      throw error
    }
    sessionAccess.clear()
    unsavedSessions.clear()
    pendingFiles.clear()
    clearAllDrafts()
    set({
      ready: true,
      initError: false,
      sessions: sortSessions(summaries),
      sessionCache: {},
      sessionLoadErrors: {},
      sessionSaveErrors: {},
      activeId: null,
    })
    return summaries.length
  } finally {
    set({ importingHistory: false })
    retrySaveSessions()
    const { activeId, ready } = get()
    // 替换失败时恢复被取消的详情读取，原有记录继续可用。
    if (activeId !== null) {
      void ensureSessionLoaded(activeId)
    } else if (!ready) {
      void initChat()
    }
  }
}

export const newChat = () => {
  if (!get().importingHistory) {
    set({ activeId: null })
    trimSessionCache()
  }
}

export const selectSession = (id: string) => {
  if (!get().importingHistory && get().sessions.some((session) => session.id === id)) {
    touchSession(id)
    set({ activeId: id })
    void ensureSessionLoaded(id)
    trimSessionCache()
  }
}

/**
 * 分支（fork）：把会话在指定消息处的内容复制成一个新会话，标题加「 -分支」。
 * 沿当前分支的每一步连同它的全部版本一起复制（重新生成、编辑后发送产生的兄弟消息），
 * 分支切换与各版本的用量都不会丢；只丢掉分叉点之后的轮次。
 * 消息重新分配 ID，附件原件按 ID 共用，删除时仍按引用计数清理。
 */
export const forkSession = (sessionId: string, messageId: string): string | null => {
  if (get().importingHistory || !get().ready || deletingSessions.has(sessionId)) {
    return null
  }
  const source = getSession(sessionId)
  if (!source) {
    return null
  }
  const origin = normalizeSession(source)
  const visible = getVisibleMessages(origin)
  const end = visible.findIndex((message) => message.id === messageId)
  if (end < 0) {
    return null
  }
  // 同一父节点下的消息互为版本；沿分支每走一步，把这一步的所有版本都留下
  const versions = new Map<string | null, string[]>()
  for (const message of origin.messages) {
    const parent = message.parentId ?? null
    versions.set(parent, [...(versions.get(parent) ?? []), message.id])
  }
  const kept = new Set<string>()
  for (const node of visible.slice(0, end + 1)) {
    for (const id of versions.get(node.parentId ?? null) ?? [node.id]) {
      kept.add(id)
    }
  }
  const messages = origin.messages.filter((message) => kept.has(message.id))
  const ids = new Map(messages.map((message) => [message.id, createId()]))
  const now = Date.now()
  const session: Session = {
    id: createId(),
    title: `${origin.title.trim() || translate('untitledChat')} -分支`,
    createdAt: now,
    updatedAt: now,
    messages: messages.map((message) => ({
      ...message,
      id: ids.get(message.id) ?? createId(),
      parentId: message.parentId ? (ids.get(message.parentId) ?? null) : null,
      selectedChildId: message.selectedChildId ? ids.get(message.selectedChildId) : undefined,
    })),
    rootMessageId: ids.get(visible[0].id) ?? null,
  }
  touchSession(session.id)
  set((state) => ({
    sessions: [toSessionSummary(session), ...state.sessions],
    sessionCache: { ...state.sessionCache, [session.id]: session },
    activeId: session.id,
  }))
  persist(session.id)
  return session.id
}

export const renameSession = (id: string, title: string) => {
  if (get().importingHistory || deletingSessions.has(id)) {
    return
  }
  const controller = getStreamController(id)
  if (controller) {
    titleRequests.delete(controller)
  }
  if (getSession(id)) {
    updateSession(id, (session) => ({ ...session, title }))
    persist(id)
  } else {
    set((state) => ({
      sessions: state.sessions.map((session) =>
        session.id === id ? { ...session, title } : session
      ),
    }))
    void db.renameSession(id, title).catch(db.reportStorageError('rename session'))
  }
}

/**
 * 批量置顶/取消置顶：列表与已缓存的会话一起更新，
 * 未打开的会话只改摘要与详情，不读入消息。
 */
export const setSessionsPinned = async (ids: string[], pinned: boolean): Promise<void> => {
  if (ids.length === 0) {
    return
  }
  const wanted = new Set(ids)
  set((state) => ({
    sessions: state.sessions.map((session) =>
      wanted.has(session.id) ? { ...session, pinned } : session
    ),
    sessionCache: Object.fromEntries(
      Object.entries(state.sessionCache).map(([id, session]) =>
        wanted.has(id) ? [id, { ...session, pinned }] : [id, session]
      )
    ),
  }))
  try {
    await db.setSessionsPinned(ids, pinned)
  } catch (error) {
    db.reportStorageError('pin sessions')(error)
  }
}

/**
 * 删除会话；本地原件仅在没有其他会话引用时清理。远端文件不删：导入、编辑、重新生成都会复用同一个附件，
 * 同一服务端文件可能被多个会话引用，不维护引用计数。
 */
export const removeSession = (id: string): Promise<boolean> => {
  const task = removeSessionData(id).finally(() => deletionTasks.delete(task))
  deletionTasks.add(task)
  return task
}

const removeSessionData = async (id: string): Promise<boolean> => {
  if (get().importingHistory || deletingSessions.has(id)) {
    return false
  }
  const epoch = historyEpoch
  deletingSessions.add(id)
  try {
    getStreamController(id)?.abort()
    // 等本会话的流收尾，避免删除之后又被收尾保存写回来。
    await waitForIdle(id)
    if (epoch !== historyEpoch) {
      return false
    }
    await db.deleteSession(id)
    if (epoch !== historyEpoch) {
      return true
    }
    sessionLoads.delete(id)
    sessionAccess.delete(id)
    unsavedSessions.delete(id)
    pendingFiles.delete(id)
    clearDraft(id)
    set((state) => ({
      sessions: state.sessions.filter((session) => session.id !== id),
      sessionCache: Object.fromEntries(
        Object.entries(state.sessionCache).filter(([key]) => key !== id)
      ),
      sessionLoadErrors: Object.fromEntries(
        Object.entries(state.sessionLoadErrors).filter(([key]) => key !== id)
      ),
      sessionSaveErrors: Object.fromEntries(
        Object.entries(state.sessionSaveErrors).filter(([key]) => key !== id)
      ),
      activeId: state.activeId === id ? null : state.activeId,
    }))
    return true
  } catch (error) {
    db.reportStorageError('delete session')(error)
    return false
  } finally {
    deletingSessions.delete(id)
    // 删除失败时保留会话，并保存停止生成后的最新状态。
    if (getSession(id)) {
      if (get().importingHistory) {
        unsavedSessions.add(id)
      } else {
        persist(id)
      }
    }
  }
}

export const stopReply = (sessionId: string) => getStreamController(sessionId)?.abort()

/**
 * 提交指定会话的最新草稿；null 表示新建会话。
 * 同步接收成功才清空草稿，附件原件由会话接管；保存失败仍通过保存入口重试。
 */
export const sendMessage = (targetSessionId: string | null) => {
  if (get().importingHistory || !get().ready) {
    return false
  }
  const prepared = prepareDraftMessage(getDraft(targetSessionId), useUploads.getState().tasks)
  if (!prepared) {
    return false
  }
  const { text, files } = prepared
  const now = Date.now()
  let sessionId = targetSessionId
  if (
    sessionId !== null &&
    (deletingSessions.has(sessionId) || getStreamController(sessionId) || !getSession(sessionId))
  ) {
    return false
  }
  if (sessionId === null) {
    const session: Session = {
      id: createId(),
      title: '',
      createdAt: now,
      updatedAt: now,
      messages: [],
      rootMessageId: null,
    }
    sessionId = session.id
    touchSession(session.id)
    set((state) => ({
      sessions: [toSessionSummary(session), ...state.sessions],
      sessionCache: { ...state.sessionCache, [session.id]: session },
      activeId: session.id,
    }))
  }
  const current = getSession(sessionId)
  if (!current) {
    return false
  }
  const history = getVisibleMessages(current)
  const question: UserMessage = {
    id: createId(),
    role: 'user',
    content: text,
    files: files.map(({ id, serverId, name, size, isImage, mimeType }) => ({
      id,
      serverId,
      // 草稿附件已上传成功，每张图片都在上传前检查过长边，超限的已缩小。
      imageSizeChecked: isImage,
      name,
      size,
      isImage,
      mimeType,
    })),
    createdAt: now,
  }
  const reply = createReply()
  updateSession(sessionId, (session) => ({
    ...appendBranch(session, history.at(-1)?.id ?? null, [question, reply]),
    updatedAt: now,
    activityAt: undefined,
  }))
  if (files.length > 0) {
    pendingFiles.set(sessionId, [
      ...(pendingFiles.get(sessionId) ?? []),
      ...files.flatMap(({ id, blob }) => (blob ? [{ id, blob }] : [])),
    ])
  }
  persist(sessionId)
  clearSentDraft(targetSessionId)
  void streamReply(sessionId, reply, { history, question })
  return true
}

/** 重新生成当前路径上的回答：在原问题下新增版本，不覆盖旧回答和后续对话。 */
export const regenerateReply = (sessionId: string, messageId?: string) => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  const session = getSession(sessionId)
  if (!session || getStreamController(sessionId)) {
    return
  }
  const path = getVisibleMessages(session)
  const index =
    messageId === undefined ? path.length - 1 : path.findIndex((m) => m.id === messageId)
  const question = path[index - 1]
  if (question?.role !== 'user' || path[index]?.role !== 'assistant') {
    return
  }
  const history = path.slice(0, index - 1)
  const reply = createReply()
  updateSession(sessionId, (s) => ({
    ...appendBranch(s, question.id, [reply]),
    updatedAt: Date.now(),
    activityAt: undefined,
  }))
  persist(sessionId)
  void streamReply(sessionId, reply, { history, question })
}

/** 编辑提问后新增同父版本；旧问题的所有回答与后续对话仍可切回。 */
export const editMessage = (
  sessionId: string,
  messageId: string,
  content: string,
  /**
   * 编辑后的附件：files 为最终保留/新增的附件（缺省沿用原消息），
   * blobs 是本次新增附件需要写入 IndexedDB 的原件。
   */
  edit: { files?: FileAttachment[]; blobs?: db.StoredFile[] } = {}
): boolean => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return false
  }
  const session = getSession(sessionId)
  if (!session || getStreamController(sessionId)) {
    return false
  }
  const path = getVisibleMessages(session)
  const index = path.findIndex((message) => message.id === messageId)
  const previous = path[index]
  const text = content.trim()
  const files = edit.files ?? (previous?.role === 'user' ? previous.files : [])
  if (previous?.role !== 'user' || (!text && files.length === 0)) {
    return false
  }
  const question: UserMessage = {
    id: createId(),
    role: 'user',
    content: text,
    files,
    createdAt: Date.now(),
  }
  if (edit.blobs?.length) {
    pendingFiles.set(sessionId, [...(pendingFiles.get(sessionId) ?? []), ...edit.blobs])
  }
  const reply = createReply()
  updateSession(sessionId, (s) => ({
    ...appendBranch(s, path[index - 1]?.id ?? null, [question, reply]),
    updatedAt: Date.now(),
    activityAt: undefined,
  }))
  persist(sessionId)
  void streamReply(sessionId, reply, { history: path.slice(0, index), question })
  return true
}

export const selectMessageVersion = (sessionId: string, messageId: string) => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  if (getStreamController(sessionId)) {
    return
  }
  updateSession(sessionId, (session) => selectVersion(session, messageId))
  persist(sessionId)
}

/** 继续最后一条未完成的回答：保留原消息与开关，仅将新流的内容追加到原块之后。 */
export const continueReply = (sessionId: string, messageId: string) => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  const session = getSession(sessionId)
  if (!session || getStreamController(sessionId)) {
    return
  }
  const path = getVisibleMessages(session)
  const question = path.at(-2)
  const previous = path.at(-1)
  if (
    question?.role !== 'user' ||
    previous?.role !== 'assistant' ||
    previous.id !== messageId ||
    !canContinueReply(previous)
  ) {
    return
  }
  const settings = useSettings.getState()
  const { thinking } = settings
  const reply: AssistantMessage = {
    ...previous,
    // 未记录请求配置的回复，续写时使用默认模型和当前开关。
    model: previous.model ?? MODEL,
    thinking: previous.thinking ?? thinking,
    search: resolveSearchMode(settings) !== 'off',
    status: 'pending',
    stopReason: undefined,
    stopDetails: undefined,
    error: undefined,
  }
  updateReply(sessionId, reply)
  updateSession(sessionId, (s) => ({ ...s, updatedAt: Date.now(), activityAt: undefined }))
  persist(sessionId)
  void streamReply(sessionId, reply, { history: path.slice(0, -2), question, prefix: previous })
}

/** 附件补传失败后重试：保留原回答位置，重新补传并请求 */
export const retryUpload = (sessionId: string, messageId: string) => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  const session = getSession(sessionId)
  if (!session || getStreamController(sessionId)) {
    return
  }
  const path = getVisibleMessages(session)
  const index = path.findIndex((message) => message.id === messageId)
  const question = path[index - 1]
  const previous = path[index]
  if (
    question?.role !== 'user' ||
    previous?.role !== 'assistant' ||
    previous.error?.kind !== 'upload'
  ) {
    return
  }
  const reply: AssistantMessage = { ...previous, status: 'pending', error: undefined }
  updateReply(sessionId, reply)
  persist(sessionId)
  void streamReply(sessionId, reply, { history: path.slice(0, index - 1), question })
}

type Request = { history: Message[]; question: UserMessage; prefix?: AssistantMessage }

/**
 * 将 serverId 写回所有引用同一附件的消息。传入 null 会清除超限旧图的 ID，触发补传。
 * 尺寸标记随有效 ID 保存，因为本地保留的是原图，刷新后可以直接复用已检查的上传副本。
 */
const saveServerIds = (sessionId: string, serverIds: ReadonlyMap<string, string | null>) => {
  if (serverIds.size === 0) {
    return
  }
  updateSession(sessionId, (session) => ({
    ...session,
    messages: session.messages.map((message) =>
      message.role === 'user' && message.files.some((file) => serverIds.has(file.id))
        ? {
            ...message,
            files: message.files.map((file) => {
              const serverId = serverIds.get(file.id)
              return serverId === undefined
                ? file
                : { ...file, serverId, imageSizeChecked: file.isImage && serverId !== null }
            }),
          }
        : message
    ),
  }))
  persist(sessionId)
}

/**
 * 附件的服务端 id：已有直接用；正在上传的等待同一任务；否则读取本地原件补传。
 * 本地也没有原件（导入的文档附件只有元数据）时返回 null，该附件只展示、不进入请求。
 */
const ensureServerId = async (apiKey: string, file: FileAttachment): Promise<string | null> => {
  if (file.serverId) {
    return file.serverId
  }
  const task = useUploads.getState().tasks[file.id]
  if (task?.status === 'done') {
    return task.serverId
  }
  const blob = await db.loadFile(file.id)
  if (!blob) {
    return null
  }
  return uploadAttachment(apiKey, file.id, blob, file.name, file.isImage)
}

/** 用会话里的最新消息替换请求快照：重传前会重置附件的 serverId，快照必须跟着更新 */
const refreshRequest = (sessionId: string, request: Request): Request => {
  const session = getSession(sessionId)
  if (!session) {
    return request
  }
  const byId = new Map(session.messages.map((message) => [message.id, message]))
  const pick = <T extends Message>(message: T): T =>
    (byId.get(message.id) as T | undefined) ?? message
  return {
    history: request.history.map(pick),
    question: pick(request.question),
    prefix: request.prefix,
  }
}

/**
 * 发送前补齐附件的 serverId。
 * - 本轮提问的附件并行补齐，任一失败则整体失败，已成功的照常写回，重试时复用成功结果；
 * - 历史轮次（仅进入上下文的）中没有 serverId 的附件，多为导入的图片：从最新的消息往前逐张补传，
 *   失败静默跳过，该附件不进入本次请求，下次发送时再试。
 */
const prepareFiles = async (sessionId: string, request: Request, signal: AbortSignal) => {
  const epoch = historyEpoch
  // 服务端判定 file_id 失效时会清掉会话里的 serverId，先用最新消息替换请求快照，
  // 否则快照里仍是旧 id，补传会直接复用它。
  request = refreshRequest(sessionId, request)
  const apiKey = useSettings.getState().apiKey ?? ''
  const serverIds = new Map<string, string>()
  // 停止生成立即生效；上传本身不取消（输入框与其他消息可能共用同一任务），完成后照常写回 serverId
  const aborted = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(getAbortReason(signal)), { once: true })
  })
  // 旧图片超限时先清除 ID，交给下方已有的附件补传流程。
  const files = [
    ...request.question.files,
    ...getContextRounds(request.history).flatMap(([user]) => user.files),
  ]
  const checked = await Promise.race([checkImageFileIds(files, signal), aborted])
  if (checked.size > 0) {
    saveServerIds(sessionId, checked)
    request = refreshRequest(sessionId, request)
  }
  const uploads = Promise.allSettled(
    request.question.files.map(async (file) => {
      const serverId = await ensureServerId(apiKey, file)
      if (serverId && serverId !== file.serverId) {
        serverIds.set(file.id, serverId)
      }
    })
  )
  void uploads.then(() => {
    if (epoch === historyEpoch) {
      saveServerIds(sessionId, serverIds)
    }
  })
  const results = await Promise.race([uploads, aborted])
  const failed = results.find((result) => result.status === 'rejected')
  if (failed) {
    throw failed.reason
  }

  const pending = new Map<string, FileAttachment>()
  for (const [user] of getContextRounds(request.history).reverse()) {
    for (const file of user.files) {
      if (!file.serverId && !serverIds.has(file.id) && !pending.has(file.id)) {
        pending.set(file.id, file)
      }
    }
  }
  for (const file of pending.values()) {
    throwIfAborted(signal)
    try {
      const serverId = await Promise.race([ensureServerId(apiKey, file), aborted])
      if (serverId) {
        serverIds.set(file.id, serverId)
        saveServerIds(sessionId, new Map([[file.id, serverId]]))
      }
    } catch {
      throwIfAborted(signal)
    }
  }

  // 用补齐后的会话重新取历史与提问，保证请求里都是 serverId
  const session = getSession(sessionId)
  const resolve = <T extends Message>(message: T): T =>
    (session?.messages.find((m) => m.id === message.id) as T | undefined) ?? message
  return {
    history: request.history.map(resolve),
    question: resolve(request.question),
    prefix: request.prefix,
  }
}

/** 本次请求实际会用到的服务端 file_id */
const collectServerFileIds = (request: Request): Set<string> => {
  const ids = new Set<string>()
  const add = (files: FileAttachment[]) => {
    for (const file of files) {
      if (file.serverId) {
        ids.add(file.serverId)
      }
    }
  }
  add(request.question.files)
  for (const [user] of getContextRounds(request.history)) {
    add(user.files)
  }
  return ids
}

/**
 * 服务端判定 file_id 失效时，清掉对应附件的 serverId 并丢弃旧的上传任务，
 * 下一次补齐会重新读取本地原件上传。报错里点名了 file_id 就只重置这些，
 * 没点名（如 invalid file_id）则重置本次请求用到的全部附件。
 */
const reuploadInvalidatedFiles = (sessionId: string, request: Request, error: unknown): boolean => {
  if (!(error instanceof ApiError) || !getFileErrorCode(error)) {
    return false
  }
  const mentioned = extractFileIds(error.message)
  // 重试时原始快照里还是上一轮已被清掉的 serverId，先换成会话里的最新消息
  const targets =
    mentioned.length > 0
      ? new Set(mentioned)
      : collectServerFileIds(refreshRequest(sessionId, request))
  const session = getSession(sessionId)
  if (targets.size === 0 || !session) {
    return false
  }
  const localIds: string[] = []
  const messages = session.messages.map((message) => {
    if (message.role !== 'user') {
      return message
    }
    let changed = false
    const files = message.files.map((file) => {
      if (!file.serverId || !targets.has(file.serverId)) {
        return file
      }
      localIds.push(file.id)
      changed = true
      return { ...file, serverId: null }
    })
    return changed ? { ...message, files } : message
  })
  if (localIds.length === 0) {
    return false
  }
  updateSession(sessionId, (current) => ({ ...current, messages }))
  // 上传任务里可能还留着同一个失效的 serverId，清掉后 ensureServerId 才会重新上传
  localIds.forEach(cancelUpload)
  persist(sessionId)
  return true
}

/** 重传前的退避等待；停止生成时立即返回，由调用方按已停止收尾 */
const waitForRetry = (attempt: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    function onAbort() {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(
      () => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      },
      FILE_RETRY_BASE_DELAY * 2 ** attempt
    )
    signal.addEventListener('abort', onAbort, { once: true })
  })

/**
 * 请求并消费流：先补齐附件的 serverId，再发请求；流式增量按动画帧刷新内存，完成、失败或停止后落盘。
 * 补传失败时回复记为 upload 错误，可重试。
 * 服务端判定 file_id 失效时重新补传后重发，退避重试且次数有上限，超过则按原始报错收尾。
 */
const streamReply = async (sessionId: string, initial: AssistantMessage, request: Request) => {
  const controller = new AbortController()
  if (!getSession(sessionId)?.title) {
    titleRequests.add(controller)
  }
  set((state) => ({ streaming: { ...state.streaming, [sessionId]: controller } }))
  let reply = initial
  /** 精细阅读：已执行的工具往返累计消息与轮次 */
  const toolMessages: MessageParam[] = []
  let toolRounds = 0
  /** 本轮生成里是否已经发生过检索 / 访问，严格模式据此判断 */
  let searchSeen = false
  /** 严格模式的强制提醒只补一次，避免与模型反复拉锯 */
  let strictEnforced = false
  /** 协议模式下模型否认读取能力时，只补一次提醒重发 */
  let protocolRetried = false
  /** 服务端拒绝客户端工具时，本次回答回退为截断读取 */
  let fineReadingFailed = false
  /** 本轮图片生成落库的附件，挂到回答上随会话同步 */
  const generatedFiles: FileAttachment[] = []
  /** 本轮请求的用量，用于防沉迷计费；重试只取最大的一轮 */
  let billed: MessageUsage | null = null
  /** 工具往返已结束各轮的累计用量 */
  let billedTotal: MessageUsage | null = null
  let frame = 0
  /** 后台标签不跑动画帧，用时间节流代替逐 token 提交，避免切回时一次补渲染上千次 */
  let lastHiddenFlush = 0
  const flush = () => {
    cancelAnimationFrame(frame)
    frame = 0
    updateReply(sessionId, reply)
  }
  streamFlushes.set(sessionId, flush)

  try {
    for (let attempt = 0; ; attempt += 1) {
      /** 附件补齐前出错属于上传失败，请求还没有发出 */
      let preparing = true
      let receivedContent = false
      try {
        const prepared = await prepareFiles(sessionId, request, controller.signal)
        preparing = false
        // 附件就绪后获取本轮信息；续写沿用原回答快照，重新生成的快照独立保存。
        const latestReminder = prepared.prefix
          ? prepared.prefix.latestReminder
          : createLatestReminder(useSettings.getState())
        reply = { ...reply, latestReminder }
        updateReply(sessionId, reply)
        persist(sessionId)
        const settings = useSettings.getState()
        // 扩展关闭时回到官方原设定；推理等级同理，关闭扩展或关闭深度思考都不携带该字段
        const model: ChatModel = settings.extensionsEnabled
          ? (initial.model ?? settings.model)
          : MODEL
        const effort =
          settings.extensionsEnabled && initial.thinking && !effortUnsupported
            ? settings.effort
            : 'off'
        // 精细阅读：文本附件只给文件名，正文由模型用 read_file / grep 自己读
        // 生成图片也挂在本答复上，历史里的图片可以作为后续生成参考图
        const attached = [
          ...prepared.history.flatMap((message) => message.files ?? []),
          ...prepared.question.files,
        ]
        const toolFiles = collectTextFiles(attached)
        const thinkingEnabled = initial.thinking ?? false
        // 搜索模式：扩展开启时用四态设置，关闭时沿用输入框的智能搜索开关
        const searchMode = resolveSearchMode(settings)
        const searchEnabled = searchMode !== 'off'
        // 标准 / 严格：搜索做成客户端函数工具，思考模式走原生工具、关闭思考走文本协议
        const clientSearch =
          model === MODEL && (searchMode === 'standard' || searchMode === 'strict')
        const searchViaText = clientSearch && !thinkingEnabled
        const fineReading =
          !fineReadingFailed &&
          settings.fineReadingEnabled &&
          model === MODEL &&
          toolFiles.length > 0
        // 子代理与附件无关：没有文件也能拆分任务、独立调研，只要是思考模式
        const subagents =
          !fineReadingFailed && settings.subagentsEnabled && model === MODEL && thinkingEnabled
        // 图片生成：配置齐全时提供，思考模式走原生工具、关闭思考走文本协议
        const imageGen = model === MODEL && imageGenReady(settings)
        // 编辑是独立工具：只有开启「支持编辑接口」时才提供，由模型决定生成还是编辑
        const imageEdit = imageGen && settings.imageGenSupportsEdit
        // 查看图片：开启图片生成即可把已生成的图放进上下文
        const imageRead = model === MODEL && settings.imageGenEnabled
        // 光标只在关闭思考（文本协议）时提供：思考模式下模型改的是推理，不是正文
        const textAgent =
          model === MODEL &&
          !thinkingEnabled &&
          (searchViaText ||
            fineReading ||
            imageGen ||
            imageEdit ||
            imageRead ||
            ((settings.subagentsEnabled || settings.cursorEnabled) && !fineReadingFailed))
        const toolMode =
          fineReading ||
          subagents ||
          textAgent ||
          (clientSearch && thinkingEnabled) ||
          ((imageGen || imageEdit || imageRead) && thinkingEnabled)
        // 文本附件过长时只发送能放下的部分，避免服务端按全文计算 token 后整条拒绝
        const excerpts = toolMode
          ? { texts: new Map<string, string>(), percent: 100 }
          : await buildFileExcerpts([...prepared.history, prepared.question])
        if (excerpts.percent < 100) {
          reply = { ...reply, fileExcerptPercent: excerpts.percent }
          updateReply(sessionId, reply)
        }
        const messages = toRequestMessages(
          prepared.history,
          prepared.question,
          prepared.prefix,
          thinkingEnabled,
          latestReminder,
          // deepseek-v4-pro 不支持 latest_reminder 角色，带上会整条请求被拒
          model === MODEL,
          excerpts.texts,
          toolMode
        )
        // 前几轮工具往返的 assistant / tool_result 消息
        messages.push(...toolMessages)
        const roundStart = reply.blocks.length
        // deepseek-v4-pro 不支持服务端工具调用与自动标题，声明了会整条请求被拒
        const supportsTools = model === MODEL
        // 安全审核：关闭时不携带 safety_check，等同服务端默认的 low
        const safety = safetyCheckParam()
        // 自定义提示词追加在默认提示词之后，不受模型参数总开关影响
        const customPrompt = customPromptSuffix()
        const systemPrompt = customPrompt ? `${SYSTEM_PROMPT}\n\n${customPrompt}` : SYSTEM_PROMPT
        // 搜索工具的约束：标准 / 严格要求模型走客户端函数工具，关闭时禁止联网搜索
        const clientToolsInThinking =
          (fineReading && thinkingEnabled) ||
          subagents ||
          ((imageGen || imageEdit || imageRead) && thinkingEnabled) ||
          (clientSearch && thinkingEnabled)
        const searchPrompt =
          searchMode === 'strict'
            ? SEARCH_STRICT_PROMPT
            : searchMode === 'standard'
              ? SEARCH_STANDARD_PROMPT
              : !searchEnabled && clientToolsInThinking
                ? '本轮不要使用联网搜索工具；用户消息里的链接可以用 deepseek_read_url 阅读。'
                : ''
        const baseSystem = textAgent
          ? `${systemPrompt}\n\n${buildToolProtocol({
              search: searchViaText,
              files: fineReading,
              subagents: settings.subagentsEnabled && !fineReadingFailed,
              cursor: settings.cursorEnabled && !fineReadingFailed,
              images: imageGen,
              edits: imageEdit,
              reads: imageRead,
            })}`
          : systemPrompt
        const events = streamMessage(
          settings.apiKey ?? '',
          {
            model,
            system: searchPrompt ? `${baseSystem}\n\n${searchPrompt}` : baseSystem,
            messages,
            thinking: { type: thinkingEnabled ? 'enabled' : 'disabled' },
            ...(effort === 'off' ? {} : { reasoning_effort: effort }),
            ...(safety ? { safety_check: safety } : {}),
            ...modelParams(),
            ...(supportsTools
              ? {
                  tools: serverTools(
                    searchEnabled,
                    clientSearch && thinkingEnabled,
                    fineReading && thinkingEnabled,
                    subagents,
                    imageGen && thinkingEnabled,
                    imageEdit && thinkingEnabled,
                    imageRead && thinkingEnabled
                  ),
                }
              : {}),
            ...(supportsTools && titleRequests.has(controller) ? { title: { enabled: true } } : {}),
          },
          controller.signal
        )
        const blockIndexes = new Map<number, number>()
        for await (const event of events) {
          if (event.type === 'message_start') {
            const usage = event.message?.usage
            if (usage) {
              billed = mergeUsage(billed, usage)
            }
          } else if (event.type === 'message_delta' && event.usage) {
            billed = mergeUsage(billed, event.usage)
          }
          receivedContent ||= event.type === 'content_block_start'
          if (
            event.type === 'message_delta' &&
            (event.delta.stop_reason === 'end_turn' || event.delta.stop_reason === 'max_tokens') &&
            event.delta.title?.trim() &&
            titleRequests.has(controller) &&
            !controller.signal.aborted &&
            !get().importingHistory
          ) {
            const title = event.delta.title.trim()
            updateSession(sessionId, (session) => (session.title ? session : { ...session, title }))
            titleRequests.delete(controller)
          }
          reply = applyEvent(reply, event, Date.now(), blockIndexes)
          if (document.visibilityState === 'hidden') {
            const now = performance.now()
            if (now - lastHiddenFlush >= HIDDEN_FLUSH_MS) {
              lastHiddenFlush = now
              flush()
            }
          } else {
            frame ||= requestAnimationFrame(flush)
          }
        }
        reply = settleReply(reply, 'done', Date.now())
        // 判断本轮是否发生过检索 / 访问：服务端搜索块与客户端 web_search 调用都算
        searchSeen ||= reply.blocks
          .slice(roundStart)
          .some(
            (block) =>
              block.type === 'server_tool_use' ||
              (block.type === 'tool_use' && block.name === 'web_search')
          )
        // 精细阅读（思考模式）：模型请求工具后本地执行，把结果回传继续生成
        const toolUses =
          toolMode && thinkingEnabled
            ? reply.blocks.slice(roundStart).filter((block) => block.type === 'tool_use')
            : []
        if (
          reply.stopReason === 'tool_use' &&
          toolUses.length > 0 &&
          toolRounds < MAX_TOOL_ROUNDS &&
          !controller.signal.aborted
        ) {
          toolRounds += 1
          // 同一轮里的多个工具调用与多个子代理并行执行，全部返回后才继续生成
          const results = await Promise.all(
            toolUses.map(async (use) => {
              if (use.name === 'dispatch_subagent' && subagents) {
                const input = (use.input ?? {}) as Record<string, unknown>
                const content = await runSubagent({
                  apiKey: settings.apiKey ?? '',
                  model,
                  task: String(input.task ?? ''),
                  files: pickSubagentFiles(toolFiles, input),
                  depth: 1,
                  maxDepth: settings.maxSubagentDepth,
                  signal: controller.signal,
                  onUsage: (usage) => {
                    billedTotal = sumUsage(billedTotal, usage)
                  },
                })
                return { id: use.id, content: content || translate('subagentEmptyResult') }
              }
              if (use.name === 'web_search' && clientSearch && thinkingEnabled) {
                return {
                  id: use.id,
                  content: await searchToolResult(use.input, {
                    apiKey: settings.apiKey ?? '',
                    signal: controller.signal,
                    onUsage: (usage) => {
                      billedTotal = sumUsage(billedTotal, usage)
                    },
                  }),
                }
              }
              if (use.name === 'read_image' && imageRead) {
                const result = await runReadImageTool(
                  use.input,
                  [...attached, ...(reply.files ?? [])],
                  controller.signal
                )
                return { id: use.id, content: result.content, images: result.images }
              }
              if (
                (use.name === 'generate_image' && imageGen) ||
                (use.name === 'edit_image' && imageEdit)
              ) {
                // 本轮刚生成的图片也挂在回答上，同一轮里可以直接拿来编辑
                const result = await runImageTool(
                  use.name,
                  use.input,
                  [...attached, ...(reply.files ?? [])],
                  controller.signal
                )
                generatedFiles.push(...result.files)
                return { id: use.id, content: result.content }
              }
              return { id: use.id, content: await runFileTool(use.name, use.input, toolFiles) }
            })
          )
          const done = new Set(toolUses.map((use) => use.id))
          reply = {
            ...reply,
            blocks: reply.blocks.map((block) =>
              block.type === 'tool_use' && done.has(block.id)
                ? { ...block, status: 'done' as const }
                : block
            ),
          }
          const attachedImages = generatedFiles.splice(0)
          if (attachedImages.length) {
            reply = { ...reply, files: [...(reply.files ?? []), ...attachedImages] }
          }
          updateReply(sessionId, reply)
          if (attachedImages.length) {
            persist(sessionId)
          }
          toolMessages.push(...toToolRoundMessages(reply, results, roundStart))
          billedTotal = sumUsage(billedTotal, billed)
          billed = null
          continue
        }
        // 精细阅读（非思考）：解析正文里的工具指令，清理后以普通对话轮次继续
        if (textAgent && toolRounds < MAX_TOOL_ROUNDS && !controller.signal.aborted) {
          const calls = parseTextToolCalls(getReplyText(reply))
          if (calls.length > 0) {
            toolRounds += 1
            // 已读取的记录以工具块留下，便于回看；指令本身从正文移除
            const records = calls.map((call, index) => ({
              type: 'tool_use' as const,
              id: `text-tool-${Date.now()}-${index}`,
              name: call.name,
              input: call.input,
              status: 'done' as const,
            }))
            reply = {
              ...reply,
              blocks: [
                ...reply.blocks.map((block) =>
                  block.type === 'text' ? { ...block, text: stripTextToolCalls(block.text) } : block
                ),
                ...records,
              ],
            }
            updateReply(sessionId, reply)
            // 多条指令与多个子代理并行执行，全部返回后一起回传
            const readImages: string[] = []
            const results = await Promise.all(
              calls.map(async (call, index) => {
                if (call.name === CURSOR_TOOL_NAME) {
                  return runCursorTool(reply.blocks, records[index])
                }
                if (call.name === 'web_search' && searchViaText) {
                  return await searchToolResult(
                    { query: call.input.query ?? '' },
                    {
                      apiKey: settings.apiKey ?? '',
                      signal: controller.signal,
                      onUsage: (usage) => {
                        billedTotal = sumUsage(billedTotal, usage)
                      },
                    }
                  )
                }
                if (call.name === 'read_image' && imageRead) {
                  const result = await runReadImageTool(
                    call.input,
                    [...attached, ...(reply.files ?? [])],
                    controller.signal
                  )
                  readImages.push(...result.images)
                  return result.content
                }
                if (
                  (call.name === 'generate_image' && imageGen) ||
                  (call.name === 'edit_image' && imageEdit)
                ) {
                  const result = await runImageTool(
                    call.name,
                    call.input,
                    [...attached, ...(reply.files ?? [])],
                    controller.signal
                  )
                  generatedFiles.push(...result.files)
                  return result.content
                }
                if (call.name === 'dispatch_subagent') {
                  const fileNames = String(call.input.files ?? '')
                    .split(',')
                    .map((name) => name.trim())
                    .filter(Boolean)
                  const content = await runSubagent({
                    apiKey: settings.apiKey ?? '',
                    model,
                    task: String(call.input.task ?? ''),
                    files: pickSubagentFiles(toolFiles, { files: fileNames }),
                    depth: 1,
                    maxDepth: settings.maxSubagentDepth,
                    signal: controller.signal,
                    onUsage: (usage) => {
                      billedTotal = sumUsage(billedTotal, usage)
                    },
                  })
                  return content || translate('subagentEmptyResult')
                }
                return runFileTool(call.name, call.input, toolFiles)
              })
            )
            if (generatedFiles.length) {
              reply = {
                ...reply,
                files: [...(reply.files ?? []), ...generatedFiles],
              }
              generatedFiles.length = 0
              updateReply(sessionId, reply)
              persist(sessionId)
            }
            // 只回传本轮新增的正文，避免旧轮次重复进入上下文
            toolMessages.push(
              ...toTextRoundMessages(
                { ...reply, blocks: reply.blocks.slice(roundStart) },
                formatToolResults(results),
                readImages
              )
            )
            billedTotal = sumUsage(billedTotal, billed)
            billed = null
            continue
          }
          // 模型否认自己有读取能力：清掉否认正文，补一条提醒后重发一次
          if (
            !protocolRetried &&
            toolRounds === 0 &&
            toolFiles.length > 0 &&
            deniesToolAbility(getReplyText(reply))
          ) {
            protocolRetried = true
            reply = {
              ...reply,
              blocks: reply.blocks.map((block) =>
                block.type === 'text' ? { ...block, text: '' } : block
              ),
            }
            updateReply(sessionId, reply)
            toolMessages.push({
              role: 'user',
              content: `再次确认：你已接入客户端工具，可以直接读取用户上传的附件，不需要用户粘贴内容。现在请直接输出一行 <calltool name="read_file">{"file":"${toolFiles[0].name}"}</calltool> 读取文件，不要回答无法读取文件。`,
            })
            continue
          }
        }
        // 严格模式：本轮没有发生检索 / 访问时，清掉正文并要求先检索一次
        if (
          searchMode === 'strict' &&
          !searchSeen &&
          !strictEnforced &&
          !controller.signal.aborted
        ) {
          strictEnforced = true
          reply = {
            ...reply,
            blocks: reply.blocks.map((block) => {
              if (block.type === 'text') {
                return { ...block, text: '' }
              }
              if (block.type === 'thinking') {
                return { ...block, thinking: '' }
              }
              return block
            }),
            status: 'streaming',
          }
          updateReply(sessionId, reply)
          toolMessages.push({ role: 'user', content: translate('searchStrictReminder') })
          continue
        }
        break
      } catch (error) {
        if (controller.signal.aborted) {
          reply = settleReply(reply, 'stopped', Date.now())
          break
        }
        if (preparing) {
          reply = settleReply(reply, 'error', Date.now(), {
            kind: 'upload',
            message: '',
            localMessage: describeUploadError(error),
            retryable: isRetryableApiError(error),
          })
          break
        }
        // 服务端拒绝客户端工具：本次回答回退为截断读取后重发
        if (
          !fineReadingFailed &&
          !receivedContent &&
          (useSettings.getState().fineReadingEnabled || useSettings.getState().subagentsEnabled) &&
          error instanceof ApiError &&
          error.status === 400 &&
          /tool_use|client tool|tools:/i.test(error.message)
        ) {
          fineReadingFailed = true
          showToast(
            translate(
              useSettings.getState().fineReadingEnabled
                ? 'fineReadingFallbackToast'
                : 'toolFallbackToast'
            )
          )
          continue
        }
        // 服务端不认识 reasoning_effort：去掉该字段重发一次，之后本会话不再携带
        if (
          !effortUnsupported &&
          error instanceof ApiError &&
          error.status === 400 &&
          /reasoning_effort|extra inputs|not permitted|unknown/i.test(error.message)
        ) {
          effortUnsupported = true
          showToast(translate('effortUnsupportedToast'))
          continue
        }
        // 附件失效：重新补传后重发。收到过内容块（含丢弃的客户端工具）后不自动重发。
        if (
          attempt < FILE_RETRY_LIMIT &&
          !receivedContent &&
          reuploadInvalidatedFiles(sessionId, request, error)
        ) {
          await waitForRetry(attempt, controller.signal)
          if (controller.signal.aborted) {
            reply = settleReply(reply, 'stopped', Date.now())
            break
          }
          continue
        }
        // 服务端以余额不足拒绝时，立刻让输入框上方出现提示，不等下一次轮询
        if (classifyApiError(error) === 'insufficientBalance') {
          markBalanceInsufficient()
        }
        if (error instanceof ApiError && error.kind === 'interrupted' && reply.stopReason) {
          // 已收到 message_delta 的结束原因，只是缺了结尾的 message_stop
          reply = settleReply(reply, 'done', Date.now())
        } else if (error instanceof ApiError) {
          reply = settleReply(reply, 'error', Date.now(), {
            kind: error.kind,
            message: error.message,
            status: error.status,
            localMessage: error.localMessage,
          })
        } else {
          reply = settleReply(reply, 'error', Date.now(), {
            kind: 'protocol',
            message: error instanceof Error ? error.message : String(error),
          })
        }
        break
      }
    }
  } finally {
    // 停止或失败也按已产生的用量计费，避免靠中断绕过防沉迷；单价按本轮实际模型
    const usage = sumUsage(billedTotal, billed)
    if (usage) {
      addUsage(usage, reply.model ?? initial.model ?? MODEL)
      // 本轮已按用量计费，余额随之变化，立即复查一次
      refreshBalance()
    }
    // 回答正常结束后生成「猜你想问」，只取最近几轮并截断
    if (reply.status === 'done' && useSettings.getState().suggestionsEnabled) {
      const session = getSession(sessionId)
      if (session) {
        void requestSuggestions(reply.id, suggestionContext(session))
      }
    }
    titleRequests.delete(controller)
    streamFlushes.delete(sessionId)
    cancelAnimationFrame(frame)
    updateReply(sessionId, reply)
    set((state) => ({
      streaming: Object.fromEntries(
        Object.entries(state.streaming).filter(([id]) => id !== sessionId)
      ),
    }))
    persist(sessionId)
  }
}
