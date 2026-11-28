import { mergeTombstones, pruneTombstones, type Tombstones } from './merge.js'

const KEY = 'chat-demo:sync-tombstones'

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
}
