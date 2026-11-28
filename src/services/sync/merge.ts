import type { Session } from '../chat/types.js'

/** 删除墓碑：会话 id → 删除时间（毫秒）。永久保留，删除只能由恢复操作撤销。 */
export type Tombstones = Record<string, number>

/** 旧版整包快照（v1），只在桶里还没有清单时读取，用于迁移 */
export type Snapshot = {
  version: 1
  deviceId: string
  updatedAt: number
  sessions: Session[]
  tombstones: Tombstones
}

/** 清单条目：内容存放在 owner 设备的 sessions/ 下 */
export type ManifestEntry = { id: string; updatedAt: number; owner: string }

/** 设备清单：只记录元数据，内容按会话单独存放，避免每次同步整包上传 */
export type Manifest = {
  version: 2
  deviceId: string
  updatedAt: number
  sessions: ManifestEntry[]
}

/** 指令：删除会话。删除后立刻上传，不等下一次整轮同步 */
export type DeleteOp = {
  version: 1
  deviceId: string
  at: number
  deletes: { id: string; at: number }[]
}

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

/** 云端内容可能被手工改过：结构不对的对象整条忽略，不让坏数据覆盖本地 */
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

export const parseManifest = (value: unknown): Manifest | null => {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const manifest = value as Partial<Manifest>
  if (manifest.version !== 2 || typeof manifest.deviceId !== 'string') {
    return null
  }
  return {
    version: 2,
    deviceId: manifest.deviceId,
    updatedAt: typeof manifest.updatedAt === 'number' ? manifest.updatedAt : 0,
    sessions: Array.isArray(manifest.sessions)
      ? manifest.sessions.filter(
          (entry): entry is ManifestEntry =>
            typeof entry === 'object' &&
            entry !== null &&
            typeof entry.id === 'string' &&
            typeof entry.updatedAt === 'number' &&
            typeof entry.owner === 'string'
        )
      : [],
  }
}

export const parseDeleteOp = (value: unknown): DeleteOp | null => {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const op = value as Partial<DeleteOp>
  if (op.version !== 1 || !Array.isArray(op.deletes)) {
    return null
  }
  return {
    version: 1,
    deviceId: typeof op.deviceId === 'string' ? op.deviceId : '',
    at: typeof op.at === 'number' ? op.at : 0,
    deletes: op.deletes.filter(
      (item): item is { id: string; at: number } =>
        typeof item === 'object' &&
        item !== null &&
        typeof item.id === 'string' &&
        typeof item.at === 'number'
    ),
  }
}

export type Resolution = {
  /** 本设备清单：本地与云端并集，内容指向 owner */
  entries: ManifestEntry[]
  /** 本地更新、需要上传内容的会话 */
  upload: Session[]
  /** 云端更新、需要下载内容的会话 */
  pull: { id: string; owner: string }[]
  /** 本地应删除的会话 */
  remove: string[]
}

/**
 * 扫描本地与云端清单算出差集：
 * 每个会话按 updatedAt 取新，墓碑时间不早于任何一方时才删除（删除优先，不吞掉删除后的编辑）。
 * `restore` 模式只拉取：云端版本一律覆盖本地，本机改动不上传、本地独有的会话也不删除，
 * 此时墓碑不参与判断，避免刚恢复的会话又被删除记录挡住。
 */
export const resolveSessions = (
  me: string,
  local: Session[],
  manifests: Manifest[],
  tombstones: Tombstones,
  mode: 'merge' | 'restore' = 'merge'
): Resolution => {
  const best = new Map<string, ManifestEntry>()
  for (const manifest of manifests) {
    for (const entry of manifest.sessions) {
      const current = best.get(entry.id)
      if (!current || entry.updatedAt > current.updatedAt) {
        best.set(entry.id, entry)
      }
    }
  }
  const localById = new Map(local.map((session) => [session.id, session]))
  const ids = new Set([...localById.keys(), ...best.keys()])
  const upload: Session[] = []
  const pull: { id: string; owner: string }[] = []
  const entries: ManifestEntry[] = []
  const remove: string[] = []
  for (const id of ids) {
    const localSession = localById.get(id)
    const remote = best.get(id)
    const localAt = localSession?.updatedAt ?? 0
    const remoteAt = remote?.updatedAt ?? 0
    if (mode === 'restore') {
      // 只拉取：云端有就以云端为准，时间相同视为已经是同一份，避免每轮重复下载
      if (remote) {
        entries.push({ id, updatedAt: remoteAt, owner: remote.owner })
        if (!localSession || localAt !== remoteAt) {
          pull.push({ id, owner: remote.owner })
        }
      }
      continue
    }
    const deletedAt = tombstones[id] ?? 0
    if (deletedAt > 0 && Math.max(localAt, remoteAt) <= deletedAt) {
      if (localSession) {
        remove.push(id)
      }
      continue
    }
    if (localSession && (!remote || localAt > remoteAt)) {
      upload.push(localSession)
      entries.push({ id, updatedAt: localAt, owner: me })
      continue
    }
    if (remote) {
      entries.push({ id, updatedAt: remoteAt, owner: remote.owner })
      if (!localSession || localAt < remoteAt) {
        pull.push({ id, owner: remote.owner })
      }
    }
  }
  entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return { entries, upload, pull, remove }
}

/** 会话引用的附件 id（所有引用同一 id 的消息共用一份原件） */
export const sessionFileIds = (sessions: Session[]): string[] => {
  const ids = new Set<string>()
  for (const session of sessions) {
    for (const message of session.messages) {
      if (message.role === 'user') {
        for (const file of message.files ?? []) {
          ids.add(file.id)
        }
      }
    }
  }
  return [...ids]
}
