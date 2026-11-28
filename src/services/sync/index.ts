import { create } from 'zustand'
import {
  deleteSessions,
  hasFile,
  loadAllSessions,
  loadFile,
  saveFiles,
  saveSessions,
} from '../chat/db.js'
import { refreshAfterSync } from '../chat/store.js'
import type { Session } from '../chat/types.js'
import { useSettings } from '../settings.js'
import {
  mergeTombstones,
  parseDeleteOp,
  parseManifest,
  parseSnapshot,
  pruneTombstones,
  resolveSessions,
  sessionFileIds,
  TOMBSTONE_TTL,
  type DeleteOp,
  type Manifest,
  type Tombstones,
} from './merge.js'
import { getObject, headObject, listObjects, putObject, type S3Config } from './s3.js'
import { readTombstones, setTombstoneListener, writeTombstones } from './tombstones.js'

/**
 * 云端布局（v2）：
 * - `devices/<设备>/manifest.json`：设备清单，只有 id、更新时间与内容所在设备
 * - `devices/<设备>/sessions/<会话 id>.json`：单个会话内容，只传变更
 * - `files/<附件 id>`：附件原件
 * - `ops/<设备>/<时间>-<随机>.json`：删除指令，删除后立刻上传
 * 旧版整包快照 `devices/<设备>.json` 只在桶里还没有清单时读取，用于迁移。
 */
const DEVICES = 'devices/'
const SESSIONS = 'sessions/'
const FILES = 'files/'
const OPS = 'ops/'
const MANIFEST = 'manifest.json'
const DEVICE_KEY = 'chat-demo:sync-device'
const UPLOADED_KEY = 'chat-demo:sync-uploaded-files'
const SENT_KEY = 'chat-demo:sync-sent-deletes'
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

const readMap = (key: string): Record<string, string> => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
    if (typeof parsed !== 'object' || parsed === null) {
      return {}
    }
    const map: Record<string, string> = {}
    for (const [name, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string') {
        map[name] = value
      }
    }
    return map
  } catch {
    return {}
  }
}

const writeMap = (key: string, map: Record<string, string>): void => {
  try {
    localStorage.setItem(key, JSON.stringify(map))
  } catch {
    // 存储不可用时下一轮重新判断
  }
}

const readSent = (): Tombstones => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SENT_KEY) ?? '{}')
    if (typeof parsed !== 'object' || parsed === null) {
      return {}
    }
    const map: Tombstones = {}
    for (const [id, at] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof at === 'number' && Number.isFinite(at)) {
        map[id] = at
      }
    }
    return map
  } catch {
    return {}
  }
}

const writeSent = (sent: Tombstones): void => {
  try {
    localStorage.setItem(SENT_KEY, JSON.stringify(pruneTombstones(sent)))
  } catch {
    // 存储不可用时下一轮重发，指令重复无害
  }
}

/** 云端已有的指令直接记为已发送，避免其他设备把它当成自己的删除再发一遍 */
const markSent = (tombstones: Tombstones): void => {
  if (!Object.keys(tombstones).length) {
    return
  }
  writeSent(mergeTombstones(readSent(), tombstones))
}

/** 已上传过的附件 id，避免每轮都 HEAD 一遍 */
const uploadedFiles = () => new Set(Object.keys(readMap(UPLOADED_KEY)))
const markUploaded = (id: string) => {
  const map = readMap(UPLOADED_KEY)
  map[id] = String(Date.now())
  writeMap(UPLOADED_KEY, map)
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

type Remote = {
  manifests: Manifest[]
  deletes: { id: string; at: number }[]
  /** 旧版整包快照里的会话，仅用于迁移 */
  legacy: Session[]
}

const readRemote = async (config: S3Config): Promise<Remote> => {
  const devicePrefix = `${config.prefix}${DEVICES}`
  const objects = await listObjects(config, devicePrefix)
  const manifestObjects = objects.filter((object) => object.key.endsWith(`/${MANIFEST}`))
  report('read', 0, manifestObjects.length)
  const manifests: Manifest[] = []
  for (const [index, object] of manifestObjects.entries()) {
    const blob = await getObject(config, object.key)
    if (blob) {
      try {
        const manifest = parseManifest(JSON.parse(await blob.text()))
        if (manifest) {
          manifests.push(manifest)
        }
      } catch {
        // 单个清单损坏不影响其他设备
      }
    }
    report('read', index + 1, manifestObjects.length)
  }

  const legacy: Session[] = []
  if (!manifests.length) {
    for (const object of objects) {
      const rest = object.key.slice(devicePrefix.length)
      if (!rest || rest.includes('/') || !rest.endsWith('.json')) {
        continue
      }
      const blob = await getObject(config, object.key)
      if (!blob) {
        continue
      }
      try {
        const snapshot = parseSnapshot(JSON.parse(await blob.text()))
        if (snapshot) {
          legacy.push(...snapshot.sessions)
        }
      } catch {
        // 忽略损坏的旧快照
      }
    }
  }

  const deletes: { id: string; at: number }[] = []
  const now = Date.now()
  for (const object of await listObjects(config, `${config.prefix}${OPS}`)) {
    // 过期指令不再读取，避免指令对象越积越多时每轮都全量下载
    if (object.lastModified && now - object.lastModified > TOMBSTONE_TTL) {
      continue
    }
    const blob = await getObject(config, object.key)
    if (!blob) {
      continue
    }
    try {
      const op = parseDeleteOp(JSON.parse(await blob.text()))
      if (op) {
        deletes.push(...op.deletes)
      }
    } catch {
      // 忽略损坏的指令
    }
  }
  return { manifests, deletes, legacy }
}

const pushFiles = async (config: S3Config, sessions: Session[]): Promise<void> => {
  const uploaded = uploadedFiles()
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
      }
    }
    markUploaded(id)
    done += 1
    report('files', done, pending.length)
  }
}

/** 扫描本地缺哪些附件，避免重复下载 */
const missingFileIds = async (sessions: Session[]): Promise<string[]> => {
  const missing: string[] = []
  for (const id of sessionFileIds(sessions)) {
    if (!(await hasFile(id))) {
      missing.push(id)
    }
  }
  return missing
}

/** 把还没发过的删除墓碑作为指令上传；删除后立即调用，也用于每轮同步补发 */
let flushing: Promise<void> | null = null

export const flushDeletes = (): Promise<void> => {
  flushing ??= (async () => {
    const config = syncConfig()
    if (!config) {
      return
    }
    const sent = readSent()
    const pending = Object.entries(readTombstones()).filter(([id, at]) => (sent[id] ?? 0) < at)
    if (!pending.length) {
      return
    }
    const me = deviceId()
    const op: DeleteOp = {
      version: 1,
      deviceId: me,
      at: Date.now(),
      deletes: pending.map(([id, at]) => ({ id, at })),
    }
    await putObject(
      config,
      `${config.prefix}${OPS}${me}/${op.at}-${crypto.randomUUID()}.json`,
      encoder.encode(JSON.stringify(op)),
      'application/json'
    )
    const next = { ...sent }
    for (const [id, at] of pending) {
      next[id] = at
    }
    writeSent(next)
  })().finally(() => {
    flushing = null
  })
  return flushing
}

const run = async (): Promise<void> => {
  const config = syncConfig()
  if (!config) {
    return
  }
  useSyncStatus.setState({ syncing: true, error: null, phase: null, done: 0, total: 0 })
  try {
    const me = deviceId()
    let local = await loadAllSessions()
    const first = await readRemote(config)

    // 旧版整包快照：先把里面较新的会话落到本地，再按新布局上传一次
    if (first.legacy.length) {
      const localById = new Map(local.map((session) => [session.id, session]))
      const migrated = first.legacy.filter((session) => {
        const existing = localById.get(session.id)
        return !existing || session.updatedAt > existing.updatedAt
      })
      if (migrated.length) {
        await saveSessions(migrated)
        local = await loadAllSessions()
        await refreshAfterSync()
      }
    }

    const remoteDeletes: Tombstones = {}
    for (const item of first.deletes) {
      remoteDeletes[item.id] = Math.max(remoteDeletes[item.id] ?? 0, item.at)
    }
    writeTombstones(pruneTombstones(mergeTombstones(readTombstones(), remoteDeletes)))
    // 这些指令已经在云端，标记为已发送，避免本设备再次上传
    markSent(remoteDeletes)
    const tombstones = readTombstones()
    const resolution = resolveSessions(me, local, first.manifests, tombstones)

    // 上传前扫描：只传本地更新过的会话，内容先传、清单后传
    const pushTotal = resolution.upload.length + 1
    report('push', 0, pushTotal)
    let pushed = 0
    for (const session of resolution.upload) {
      await putObject(
        config,
        `${config.prefix}${DEVICES}${me}/${SESSIONS}${session.id}.json`,
        encoder.encode(JSON.stringify({ version: 1, session })),
        'application/json'
      )
      pushed += 1
      report('push', pushed, pushTotal)
    }
    const manifest: Manifest = {
      version: 2,
      deviceId: me,
      updatedAt: Date.now(),
      sessions: resolution.entries,
    }
    const own = first.manifests.find((item) => item.deviceId === me)
    if (!own || JSON.stringify(own.sessions) !== JSON.stringify(manifest.sessions)) {
      await putObject(
        config,
        `${config.prefix}${DEVICES}${me}/${MANIFEST}`,
        encoder.encode(JSON.stringify(manifest)),
        'application/json'
      )
    }
    report('push', pushTotal, pushTotal)
    await pushFiles(config, local)
    await flushDeletes()

    // 再拉取：云端可能刚被其他设备更新，重新算差集后只下载需要的
    const second = await readRemote(config)
    const remoteDeletes2: Tombstones = {}
    for (const item of second.deletes) {
      remoteDeletes2[item.id] = Math.max(remoteDeletes2[item.id] ?? 0, item.at)
    }
    writeTombstones(pruneTombstones(mergeTombstones(tombstones, remoteDeletes2)))
    markSent(remoteDeletes2)
    const pulled = resolveSessions(me, local, second.manifests, readTombstones())

    let total = pulled.pull.length
    report('download', 0, total)
    let done = 0
    for (const item of pulled.pull) {
      const blob = await getObject(
        config,
        `${config.prefix}${DEVICES}${item.owner}/${SESSIONS}${item.id}.json`
      )
      if (blob) {
        try {
          const payload = JSON.parse(await blob.text()) as { session?: unknown }
          const session = payload.session as Session | undefined
          if (session?.id) {
            await saveSessions([session])
          }
        } catch {
          // 单个会话损坏不影响其他会话
        }
      }
      done += 1
      report('download', done, total)
    }

    if (pulled.remove.length) {
      const localIds = new Set(local.map((session) => session.id))
      const removable = pulled.remove.filter((id) => localIds.has(id))
      if (removable.length) {
        await deleteSessions(removable)
      }
    }

    // 附件：只下载本地缺的
    const after = await loadAllSessions()
    const missing = await missingFileIds(after)
    if (missing.length) {
      total += missing.length
      report('download', done, total)
      for (const id of missing) {
        const blob = await getObject(config, `${config.prefix}${FILES}${id}`)
        if (blob) {
          await saveFiles([{ id, blob }])
        }
        done += 1
        report('download', done, total)
      }
    }

    if (pulled.pull.length || pulled.remove.length) {
      await refreshAfterSync()
    }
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

// 删除等操作落墓碑时立刻把指令发出去，不等下一轮同步
setTombstoneListener(() => {
  void flushDeletes().catch(() => {
    // 发送失败留给下一轮同步补发
  })
})
