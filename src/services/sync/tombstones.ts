import { mergeTombstones, pruneTombstones, type Tombstones } from './merge.js'

const KEY = 'chat-demo:sync-tombstones'
/** 恢复会话时记下的时间下限：更早的云端删除指令不再生效 */
const FLOOR_KEY = 'chat-demo:sync-delete-floor'

/** 有新墓碑时通知同步模块，把删除指令立刻发到云端 */
let notify: (() => void) | null = null

export const setTombstoneListener = (listener: (() => void) | null): void => {
  notify = listener
}

/** 本地删除墓碑：会话删除后云端才会跟着删，否则拉取会把会话找回来 */
export const readTombstones = (): Tombstones => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    if (typeof parsed !== 'object' || parsed === null) {
      return {}
    }
    const tombstones: Tombstones = {}
    for (const [id, at] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof at === 'number' && Number.isFinite(at)) {
        tombstones[id] = at
      }
    }
    return tombstones
  } catch {
    return {}
  }
}

export const writeTombstones = (tombstones: Tombstones): void => {
  try {
    localStorage.setItem(KEY, JSON.stringify(pruneTombstones(tombstones)))
  } catch {
    // 存储不可用时只在内存里生效
  }
}

export const addTombstones = (ids: string[], at = Date.now()): void => {
  if (!ids.length) {
    return
  }
  const next: Tombstones = {}
  for (const id of ids) {
    next[id] = at
  }
  writeTombstones(mergeTombstones(readTombstones(), next))
  notify?.()
}

/** 会话重新出现在本地时清掉旧墓碑，避免下一次同步又把它删掉 */
export const removeTombstones = (ids: string[]): void => {
  if (!ids.length) {
    return
  }
  const current = readTombstones()
  const drop = new Set(ids)
  const next: Tombstones = {}
  for (const [id, at] of Object.entries(current)) {
    if (!drop.has(id)) {
      next[id] = at
    }
  }
  if (Object.keys(next).length !== Object.keys(current).length) {
    writeTombstones(next)
  }
}

export const readDeleteFloor = (): number => {
  try {
    const value = Number(localStorage.getItem(FLOOR_KEY))
    return Number.isFinite(value) && value > 0 ? value : 0
  } catch {
    return 0
  }
}

export const setDeleteFloor = (at: number): void => {
  try {
    localStorage.setItem(FLOOR_KEY, String(at))
  } catch {
    // 存储不可用时只在内存里生效
  }
}
