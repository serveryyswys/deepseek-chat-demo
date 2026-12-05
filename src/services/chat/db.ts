import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { toSessionSummary, type Session, type SessionSummary } from './types.js'
import { addTombstones } from '../sync/tombstones.js'

/** IndexedDB 存储结构版本；新增或调整存储、索引时递增。 */
const DB_VERSION = 13

/** 文件原件按附件的本地 id 存储，所有引用同一 id 的消息共用一份；用于缩略图、打开查看，以及没有 serverId 时补传。 */
export type StoredFile = {
  id: string
  blob: Blob
}

/** 待发送的删除指令：上传成功或目标会话已不存在时才移除 */
export type OutboxEntry = { id: string; at: number }

/** 云端没有的附件：记下后一段时间内不再重试，避免每轮同步都刷一遍 404 */
export type MissingFile = { id: string; at: number }

/** 文件引用留在摘要中，删除会话时通过索引判断原件是否仍被引用。 */
type StoredSessionSummary = SessionSummary & { fileIds: string[] }

interface ChatDB extends DBSchema {
  /** 当前使用的会话，界面读写都在这里 */
  sessions: { key: string; value: Session }
  sessionSummaries: {
    key: string
    value: StoredSessionSummary
    indexes: { fileIds: string }
  }
  /** 当前使用的文件原件 */
  files: { key: string; value: StoredFile }
  /**
   * 历史导入的暂存：导入过程中会话与原件只写入这两个存储，`sessions` / `files` 保持不变；
   * 全部校验通过后在一个事务中替换正式数据并清空暂存，失败时只清空暂存。
   */
  sessionsStaging: { key: string; value: Session }
  filesStaging: { key: string; value: StoredFile }
  /** 协同存储的删除指令发件箱：发送失败时留在这里，成功后移除 */
  syncOutbox: { key: string; value: OutboxEntry }
  /** 云端不存在的附件：避免每轮同步重复请求同一个 404 */
  syncMissingFiles: { key: string; value: MissingFile }
}

let dbPromise: Promise<IDBPDatabase<ChatDB>> | null = null

const storedSummary = (session: Session): StoredSessionSummary => ({
  ...toSessionSummary(session),
  fileIds: [
    ...new Set(session.messages.flatMap((message) => (message.files ?? []).map((file) => file.id))),
  ],
})

const abortTransaction = (tx: { abort(): void }) => {
  try {
    tx.abort()
  } catch {
    // 事务已因请求失败中止。
  }
}

// 每个操作拿到连接后立即创建事务；IndexedDB 按创建顺序执行范围重叠的事务，读取总能看到之前发起的写入。
const getDB = () =>
  (dbPromise ??= openDB<ChatDB>('chat-demo', DB_VERSION, {
    upgrade(db, _oldVersion, _newVersion, tx) {
      // 初始化当前格式需要的存储与索引，不迁移旧消息。
      for (const name of [
        'sessions',
        'files',
        'sessionsStaging',
        'filesStaging',
        'syncOutbox',
        'syncMissingFiles',
      ] as const) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: 'id' })
        }
      }
      const summaries = db.objectStoreNames.contains('sessionSummaries')
        ? tx.objectStore('sessionSummaries')
        : db.createObjectStore('sessionSummaries', { keyPath: 'id' })
      if (!summaries.indexNames.contains('fileIds')) {
        summaries.createIndex('fileIds', 'fileIds', { multiEntry: true })
      }
    },
  }).catch((error: unknown) => {
    // 打开失败后允许界面重试，避免一直复用已拒绝的 Promise。
    dbPromise = null
    throw error
  }))

/** 关闭连接：重置数据前必须先断开，否则删库会被阻塞 */
export const closeDB = async (): Promise<void> => {
  const pending = dbPromise
  dbPromise = null
  const db = await pending?.catch(() => undefined)
  db?.close()
}

export const loadSessionSummaries = async (): Promise<SessionSummary[]> =>
  (await (await getDB()).getAll('sessionSummaries')).map(toSessionSummary)

export const loadSession = async (id: string): Promise<Session | undefined> =>
  (await getDB()).get('sessions', id)

/** 会话搜索需要遍历全部会话（仅会话内数据，不读取附件原件） */
export const loadAllSessions = async (): Promise<Session[]> => (await getDB()).getAll('sessions')

/**
 * 分批读取全部会话，每批之间让出主线程。
 * 同步开始要整库读一遍，一次性 getAll 会把全部反序列化压进同一帧，动画与输入都会卡住。
 */
export const loadAllSessionsBatched = async (batch = 40): Promise<Session[]> => {
  const db = await getDB()
  const sessions: Session[] = []
  let lastId: string | null = null
  for (;;) {
    const range: IDBKeyRange | undefined =
      lastId === null ? undefined : IDBKeyRange.lowerBound(lastId, true)
    const page: Session[] = await db.getAll('sessions', range, batch)
    if (page.length === 0) {
      break
    }
    sessions.push(...page)
    if (page.length < batch) {
      break
    }
    lastId = page[page.length - 1].id
    // 任务边界让浏览器有机会绘制：滚动与旋转动画不会被整库读取拖住
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return sessions
}

/** 待发送的删除指令，按会话 id 去重 */
export const loadOutbox = async (): Promise<OutboxEntry[]> => (await getDB()).getAll('syncOutbox')

export const addOutbox = async (entries: OutboxEntry[]): Promise<void> => {
  if (!entries.length) {
    return
  }
  const tx = (await getDB()).transaction('syncOutbox', 'readwrite')
  await Promise.all([...entries.map((entry) => tx.store.put(entry)), tx.done])
}

export const removeOutbox = async (ids: string[]): Promise<void> => {
  if (!ids.length) {
    return
  }
  const tx = (await getDB()).transaction('syncOutbox', 'readwrite')
  await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done])
}

/** 云端不存在的附件记录，配合时间戳决定多久之后重试 */
export const loadMissingFiles = async (): Promise<MissingFile[]> =>
  (await getDB()).getAll('syncMissingFiles')

export const addMissingFiles = async (entries: MissingFile[]): Promise<void> => {
  if (!entries.length) {
    return
  }
  const tx = (await getDB()).transaction('syncMissingFiles', 'readwrite')
  await Promise.all([...entries.map((entry) => tx.store.put(entry)), tx.done])
}

export const removeMissingFiles = async (ids: string[]): Promise<void> => {
  if (!ids.length) {
    return
  }
  const tx = (await getDB()).transaction('syncMissingFiles', 'readwrite')
  await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done])
}

export const saveSession = async (session: Session, files: StoredFile[] = []): Promise<void> => {
  const summary = storedSummary(session)
  const tx = (await getDB()).transaction(['sessions', 'sessionSummaries', 'files'], 'readwrite')
  await Promise.all([
    (async () => {
      try {
        for (const file of files) {
          await tx.objectStore('files').put(file)
        }
        await tx.objectStore('sessions').put(session)
        await tx.objectStore('sessionSummaries').put(summary)
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

/** 未打开的会话也可重命名，只读取该会话，原子更新详情和列表。 */
export const renameSession = async (id: string, title: string): Promise<void> => {
  const tx = (await getDB()).transaction(['sessions', 'sessionSummaries'], 'readwrite')
  await Promise.all([
    (async () => {
      try {
        const sessions = tx.objectStore('sessions')
        const session = await sessions.get(id)
        if (session) {
          session.title = title
          await sessions.put(session)
          await tx.objectStore('sessionSummaries').put(storedSummary(session))
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

/** 批量置顶/取消置顶：只改列表摘要与会话详情，不读入消息。 */
export const setSessionsPinned = async (ids: string[], pinned: boolean): Promise<void> => {
  if (ids.length === 0) {
    return
  }
  const tx = (await getDB()).transaction(['sessions', 'sessionSummaries'], 'readwrite')
  await Promise.all([
    (async () => {
      try {
        const sessions = tx.objectStore('sessions')
        const summaries = tx.objectStore('sessionSummaries')
        for (const id of ids) {
          const summary = await summaries.get(id)
          if (summary) {
            if (pinned) {
              await summaries.put({ ...summary, pinned: true })
            } else {
              const next = { ...summary }
              delete next.pinned
              await summaries.put(next)
            }
          }
          const session = await sessions.get(id)
          if (session) {
            await sessions.put({ ...session, pinned })
          }
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

/** 删除会话，仅清理已无会话引用的本地原件；远端文件不删。 */
export const deleteSession = async (sessionId: string): Promise<void> => {
  const tx = (await getDB()).transaction(['sessions', 'sessionSummaries', 'files'], 'readwrite')
  await Promise.all([
    (async () => {
      try {
        const summaries = tx.objectStore('sessionSummaries')
        const summary = await summaries.get(sessionId)
        await tx.objectStore('sessions').delete(sessionId)
        await summaries.delete(sessionId)
        for (const id of summary?.fileIds ?? []) {
          if ((await summaries.index('fileIds').count(id)) === 0) {
            await tx.objectStore('files').delete(id)
          }
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
  // 先把指令写进发件箱，再记墓碑触发送出；记墓碑会立刻通知同步模块
  const at = Date.now()
  await addOutbox([{ id: sessionId, at }])
  addTombstones([sessionId], at)
}

/** 协同存储拉取：按云端结果删除本地会话，云端已记墓碑，这里不再重复记 */
export const deleteSessions = async (ids: string[]): Promise<void> => {
  if (!ids.length) {
    return
  }
  const tx = (await getDB()).transaction(['sessions', 'sessionSummaries', 'files'], 'readwrite')
  await Promise.all([
    (async () => {
      try {
        const summaries = tx.objectStore('sessionSummaries')
        for (const id of ids) {
          const summary = await summaries.get(id)
          await tx.objectStore('sessions').delete(id)
          await summaries.delete(id)
          for (const fileId of summary?.fileIds ?? []) {
            if ((await summaries.index('fileIds').count(fileId)) === 0) {
              await tx.objectStore('files').delete(fileId)
            }
          }
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

/** 协同存储拉取：一次写入多个会话与摘要 */
export const saveSessions = async (sessions: Session[]): Promise<void> => {
  if (!sessions.length) {
    return
  }
  const tx = (await getDB()).transaction(['sessions', 'sessionSummaries'], 'readwrite')
  await Promise.all([
    (async () => {
      try {
        for (const session of sessions) {
          await tx.objectStore('sessions').put(session)
          await tx.objectStore('sessionSummaries').put(storedSummary(session))
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

export const hasFile = async (id: string): Promise<boolean> =>
  (await (await getDB()).getKey('files', id)) !== undefined

const putFiles = async (store: 'files' | 'filesStaging', files: StoredFile[]) => {
  if (!files.length) {
    return
  }
  const tx = (await getDB()).transaction(store, 'readwrite')
  await Promise.all([...files.map((file) => tx.store.put(file)), tx.done])
}

export const saveFiles = (files: StoredFile[]): Promise<void> => putFiles('files', files)

/** 图库：本机全部图片原件 */
export const loadImageFiles = async (): Promise<StoredFile[]> => {
  const all = await (await getDB()).getAll('files')
  return all.filter((file) => file.blob.type.startsWith('image/'))
}

/** 图库删除：只删本机原件，云端对象保留 */
export const deleteFiles = async (ids: string[]): Promise<void> => {
  if (!ids.length) {
    return
  }
  const tx = (await getDB()).transaction('files', 'readwrite')
  await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done])
}

export const loadFile = async (id: string): Promise<Blob | undefined> =>
  (await (await getDB()).get('files', id))?.blob

/** 清空导入暂存：开始导入前清除上次中断（如关闭页面）遗留的数据，导入失败后清除本次写入。 */
export const clearStaging = async (): Promise<void> => {
  const tx = (await getDB()).transaction(['sessionsStaging', 'filesStaging'], 'readwrite')
  await Promise.all([
    tx.objectStore('sessionsStaging').clear(),
    tx.objectStore('filesStaging').clear(),
    tx.done,
  ])
}

export const addStagingSessions = async (sessions: Session[]): Promise<void> => {
  if (!sessions.length) {
    return
  }
  const tx = (await getDB()).transaction('sessionsStaging', 'readwrite')
  await Promise.all([...sessions.map((session) => tx.store.add(session)), tx.done])
}

export const saveStagingFiles = (files: StoredFile[]): Promise<void> =>
  putFiles('filesStaging', files)

/** 回填 MIME，保留归档中的 isImage 标识。 */
export const updateStagingFileTypes = async (
  types: ReadonlyMap<string, string>,
  sessionIds: ReadonlySet<string>
): Promise<void> => {
  if (sessionIds.size === 0) {
    return
  }
  const tx = (await getDB()).transaction('sessionsStaging', 'readwrite')
  await Promise.all([
    (async () => {
      try {
        for (const id of sessionIds) {
          const session = await tx.store.get(id)
          if (!session) {
            continue
          }
          let changed = false
          for (const message of session.messages) {
            if (message.role !== 'user') {
              continue
            }
            for (const file of message.files) {
              const type = types.get(file.id) ?? ''
              if (file.mimeType !== type) {
                file.mimeType = type
                changed = true
              }
            }
          }
          if (changed) {
            await tx.store.put(session)
          }
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

/**
 * 导入完成后用暂存替换正式数据：同一事务中替换会话、摘要和原件，并清空暂存。
 * 逐条游标复制，同一时间只读取一条记录；事务失败时整体回滚，正式数据不变。
 */
export const commitStaging = async (): Promise<SessionSummary[]> => {
  const summaries: SessionSummary[] = []
  /** 被整体替换掉的旧会话 id：协同存储要靠墓碑把它们从云端删掉 */
  const removedIds: string[] = []
  const tx = (await getDB()).transaction(
    ['sessions', 'sessionSummaries', 'files', 'sessionsStaging', 'filesStaging'],
    'readwrite'
  )
  const move = async (from: 'sessionsStaging' | 'filesStaging', to: 'sessions' | 'files') => {
    try {
      const target = tx.objectStore(to)
      if (to === 'sessions') {
        removedIds.push(...((await tx.objectStore('sessions').getAllKeys()) as string[]))
      }
      await target.clear()
      if (to === 'sessions') {
        await tx.objectStore('sessionSummaries').clear()
      }
      for (
        let cursor = await tx.objectStore(from).openCursor();
        cursor;
        cursor = await cursor.continue()
      ) {
        await target.put(cursor.value)
        if (to === 'sessions') {
          const summary = storedSummary(cursor.value as Session)
          await tx.objectStore('sessionSummaries').put(summary)
          summaries.push(toSessionSummary(summary))
        }
      }
      await tx.objectStore(from).clear()
    } catch (error) {
      // 同步抛出的错误不会让事务自动回滚，需显式中止，避免只提交清空和部分移入。
      abortTransaction(tx)
      throw error
    }
  }
  await Promise.all([move('sessionsStaging', 'sessions'), move('filesStaging', 'files'), tx.done])
  // 只给真正消失的会话记墓碑：导入文件里仍存在的 id 不能被当成删除
  const kept = new Set(summaries.map((summary) => summary.id))
  const removed = removedIds.filter((id) => !kept.has(id))
  const at = Date.now()
  await addOutbox(removed.map((id) => ({ id, at })))
  addTombstones(removed, at)
  // 直接返回本次提交的列表，调用方无需在替换成功后再发起可能失败的读取。
  return summaries
}

/** 本地存储失败不打断对话，只在控制台留痕 */
export const reportStorageError = (action: string) => (error: unknown) => {
  // eslint-disable-next-line no-console
  console.error(`[storage] ${action} failed`, error)
}
