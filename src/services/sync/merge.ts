import type { Session } from '../chat/types.js'

/** 删除墓碑：会话 id → 删除时间（毫秒） */
export type Tombstones = Record<string, number>

/** 云端快照：每台设备各存一份，合并时全量读取，避免多端写同一对象 */
export type Snapshot = {
  version: 1
  deviceId: string
  updatedAt: number
  sessions: Session[]
  tombstones: Tombstones
}

/** 墓碑保留 30 天，过期后不再参与合并 */
export const TOMBSTONE_TTL = 30 * 24 * 60 * 60 * 1000

export const mergeTombstones = (...maps: Tombstones[]): Tombstones => {
  const merged: Tombstones = {}
  for (const map of maps) {
    for (const [id, at] of Object.entries(map)) {
      if (Number.isFinite(at)) {
        merged[id] = Math.max(merged[id] ?? 0, at)
      }
    }
  }
  return merged
}

export const pruneTombstones = (tombstones: Tombstones, now = Date.now()): Tombstones => {
  const kept: Tombstones = {}
  for (const [id, at] of Object.entries(tombstones)) {
    if (now - at < TOMBSTONE_TTL) {
      kept[id] = at
    }
  }
  return kept
}

const isSession = (value: unknown): value is Session => {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const session = value as Partial<Session>
  return (
    typeof session.id === 'string' &&
    typeof session.title === 'string' &&
    typeof session.updatedAt === 'number' &&
    Array.isArray(session.messages)
  )
}

/** 云端内容可能被手工改过：结构不对的快照整条忽略，不让坏数据覆盖本地 */
export const parseSnapshot = (value: unknown): Snapshot | null => {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const snapshot = value as Partial<Snapshot>
  if (snapshot.version !== 1 || !Array.isArray(snapshot.sessions)) {
    return null
  }
  return {
    version: 1,
    deviceId: typeof snapshot.deviceId === 'string' ? snapshot.deviceId : '',
    updatedAt: typeof snapshot.updatedAt === 'number' ? snapshot.updatedAt : 0,
    sessions: snapshot.sessions.filter(isSession),
    tombstones:
      typeof snapshot.tombstones === 'object' && snapshot.tombstones !== null
        ? snapshot.tombstones
        : {},
  }
}

export type Merged = { sessions: Session[]; tombstones: Tombstones }

/**
 * 合并本地与云端的会话：同一 id 取 updatedAt 较新的一份；
 * 墓碑时间不早于会话更新时间时删除（删除优先，但不覆盖此后的编辑）。
 */
export const mergeSessions = (
  local: Session[],
  remote: Session[],
  tombstones: Tombstones
): Merged => {
  const byId = new Map<string, Session>()
  for (const session of local) {
    byId.set(session.id, session)
  }
  for (const session of remote) {
    const existing = byId.get(session.id)
    if (!existing || session.updatedAt > existing.updatedAt) {
      byId.set(session.id, session)
    }
  }
  for (const [id, deletedAt] of Object.entries(tombstones)) {
    const session = byId.get(id)
    if (session && session.updatedAt <= deletedAt) {
      byId.delete(id)
    }
  }
  return {
    sessions: [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt),
    tombstones,
  }
}

/** 会话引用的附件 id（所有引用同一 id 的消息共用一份原件） */
export const sessionFileIds = (sessions: Session[]): string[] => {
  const ids = new Set<string>()
  for (const session of sessions) {
    for (const message of session.messages) {
      if (message.role === 'user') {
        for (const file of message.files) {
          ids.add(file.id)
        }
      }
    }
  }
  return [...ids]
}
