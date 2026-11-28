import { create } from 'zustand'
import {
  deleteSessions,
  hasFile,
  loadAllSessions,
  loadFile,
  saveFiles,
  saveSessions,
} from '../chat/db.js'
import { refreshAfterSync, useChatStore } from '../chat/store.js'
import type { Session } from '../chat/types.js'
import { useSettings } from '../settings.js'
import {
  mergeSessions,
  mergeTombstones,
  parseSnapshot,
  pruneTombstones,
  sessionFileIds,
  type Snapshot,
} from './merge.js'
import { getObject, headObject, listObjects, putObject, type S3Config } from './s3.js'
import { readTombstones, writeTombstones } from './tombstones.js'

/**
 * 云端布局：`devices/<设备>.json` 是每台设备合并后的快照，`files/<附件 id>` 是原件。
 * 每台设备只写自己的快照，多端同时同步也不会互相覆盖。
 */
const DEVICES = 'devices/'
const FILES = 'files/'
const DEVICE_KEY = 'chat-demo:sync-device'
const UPLOADED_KEY = 'chat-demo:sync-uploaded-files'
const encoder = new TextEncoder()

export type SyncPhase = 'read' | 'push' | 'files' | 'pull' | 'download'

export type SyncState = {
  syncing: boolean
  /** 当前阶段；空闲时为 null */
  phase: SyncPhase | null
  done: number
  total: number
  lastSyncAt: number | null
  error: string | null
}

export const useSyncStatus = create<SyncState>(() => ({
  syncing: false,
  phase: null,
  done: 0,
  total: 0,
  lastSyncAt: null,
  error: null,
}))

const report = (phase: SyncPhase, done = 0, total = 0) =>
  useSyncStatus.setState({ phase, done, total })

/** 已上传过的附件 id，避免每轮都 HEAD 一遍 */
const readUploaded = (): Set<string> => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(UPLOADED_KEY) ?? '[]')
    return new Set(
      Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
    )
  } catch {
    return new Set()
  }
}

const writeUploaded = (ids: Set<string>) => {
  try {
    localStorage.setItem(UPLOADED_KEY, JSON.stringify([...ids]))
  } catch {
    // 存储不可用时下一轮重新 HEAD
  }
}

const deviceId = (): string => {
  try {
    const saved = localStorage.getItem(DEVICE_KEY)
    if (saved) {
      return saved
    }
    const id = crypto.randomUUID()
    localStorage.setItem(DEVICE_KEY, id)
    return id
  } catch {
    return crypto.randomUUID()
  }
}

/** 读取设置里的连接信息；未启用或没填全时返回 null */
export const syncConfig = (): S3Config | null => {
  const settings = useSettings.getState()
  if (!settings.syncEnabled) {
    return null
  }
  const endpoint = settings.syncEndpoint.trim().replace(/\/+$/, '')
  const bucket = settings.syncBucket.trim()
  const accessKey = settings.syncAccessKey.trim()
  const secretKey = settings.syncSecretKey.trim()
  if (!endpoint || !bucket || !accessKey || !secretKey) {
    return null
  }
  try {
    new URL(endpoint)
  } catch {
    return null
  }
  const rawPrefix = settings.syncPrefix.trim().replace(/^\/+/, '')
  return {
    endpoint,
    region: settings.syncRegion.trim() || 'us-east-1',
    bucket,
    accessKey,
    secretKey,
    prefix: rawPrefix ? `${rawPrefix.replace(/\/+$/, '')}/` : '',
    pathStyle: settings.syncUsePathStyle,
  }
}

const readRemote = async (config: S3Config, phase: SyncPhase): Promise<Snapshot[]> => {
  const keys = await listObjects(config, `${config.prefix}${DEVICES}`)
  report(phase, 0, keys.length)
  const snapshots: Snapshot[] = []
  for (const [index, key] of keys.entries()) {
    const blob = await getObject(config, key)
    if (blob) {
      try {
        const snapshot = parseSnapshot(JSON.parse(await blob.text()))
        if (snapshot) {
          snapshots.push(snapshot)
        }
      } catch {
        // 单个快照损坏不影响其他设备
      }
    }
    report(phase, index + 1, keys.length)
  }
  return snapshots
}

const pushFiles = async (config: S3Config, sessions: Session[]): Promise<void> => {
  const uploaded = readUploaded()
  const pending: string[] = []
  for (const id of sessionFileIds(sessions)) {
    if (!uploaded.has(id) && (await hasFile(id))) {
      pending.push(id)
    }
  }
  if (!pending.length) {
    return
  }
  report('files', 0, pending.length)
  let done = 0
  for (const id of pending) {
    const key = `${config.prefix}${FILES}${id}`
    if (!(await headObject(config, key))) {
      const blob = await loadFile(id)
      if (blob) {
        await putObject(config, key, blob, blob.type || 'application/octet-stream')
        uploaded.add(id)
      }
    } else {
      uploaded.add(id)
    }
    done += 1
    report('files', done, pending.length)
  }
  writeUploaded(uploaded)
}

const pullFiles = async (config: S3Config, sessions: Session[]): Promise<void> => {
  const missing: string[] = []
  for (const id of sessionFileIds(sessions)) {
    if (!(await hasFile(id))) {
      missing.push(id)
    }
  }
  if (!missing.length) {
    return
  }
  report('download', 0, missing.length)
  let done = 0
  for (const id of missing) {
    const blob = await getObject(config, `${config.prefix}${FILES}${id}`)
    if (blob) {
      await saveFiles([{ id, blob }])
    }
    done += 1
    report('download', done, missing.length)
  }
}

/** 把合并结果写回本地：更新较新的会话、删除云端已删的会话；流式中的会话不动 */
const applyLocal = async (merged: Session[], local: Session[]): Promise<void> => {
  const streaming = useChatStore.getState().streaming
  const localById = new Map(local.map((session) => [session.id, session]))
  const mergedIds = new Set(merged.map((session) => session.id))
  const writes = merged.filter((session) => {
    if (streaming[session.id]) {
      return false
    }
    const existing = localById.get(session.id)
    return !existing || existing.updatedAt !== session.updatedAt
  })
  const deletes = local
    .map((session) => session.id)
    .filter((id) => {
      return !mergedIds.has(id) && !streaming[id]
    })
  if (writes.length) {
    await saveSessions(writes)
  }
  if (deletes.length) {
    await deleteSessions(deletes)
  }
  if (writes.length || deletes.length) {
    await refreshAfterSync()
  }
}

const run = async (): Promise<void> => {
  const config = syncConfig()
  if (!config) {
    return
  }
  useSyncStatus.setState({ syncing: true, error: null, phase: null, done: 0, total: 0 })
  try {
    const local = await loadAllSessions()
    const tombstones = readTombstones()
    // 1) 先向云端合并：本地会话与各设备快照取并集，写回本设备快照
    const before = await readRemote(config, 'read')
    const merged = mergeSessions(
      local,
      before.flatMap((snapshot) => snapshot.sessions),
      pruneTombstones(mergeTombstones(tombstones, ...before.map((snapshot) => snapshot.tombstones)))
    )
    writeTombstones(merged.tombstones)
    const snapshot: Snapshot = {
      version: 1,
      deviceId: deviceId(),
      updatedAt: Date.now(),
      sessions: merged.sessions,
      tombstones: merged.tombstones,
    }
    report('push', 0, 1)
    await putObject(
      config,
      `${config.prefix}${DEVICES}${snapshot.deviceId}.json`,
      encoder.encode(JSON.stringify(snapshot)),
      'application/json'
    )
    report('push', 1, 1)
    await pushFiles(config, merged.sessions)
    // 2) 再拉取：云端可能刚被其他设备更新，重新合并后写回本地
    const after = await readRemote(config, 'pull')
    const pulled = mergeSessions(
      merged.sessions,
      after.flatMap((snapshot) => snapshot.sessions),
      pruneTombstones(
        mergeTombstones(merged.tombstones, ...after.map((snapshot) => snapshot.tombstones))
      )
    )
    writeTombstones(pulled.tombstones)
    await applyLocal(pulled.sessions, local)
    await pullFiles(config, pulled.sessions)
    useSyncStatus.setState({
      syncing: false,
      phase: null,
      done: 0,
      total: 0,
      lastSyncAt: Date.now(),
      error: null,
    })
  } catch (error) {
    useSyncStatus.setState({
      syncing: false,
      phase: null,
      done: 0,
      total: 0,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

let running: Promise<void> | null = null

/** 立即同步：先合并推送，再拉取；同一时间只跑一轮 */
export const syncNow = (): Promise<void> => {
  running ??= run().finally(() => {
    running = null
  })
  return running
}
