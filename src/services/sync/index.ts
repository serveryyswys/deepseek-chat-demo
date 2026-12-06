import { create } from 'zustand'
import {
  addMissingFiles,
  deleteSessions,
  hasFile,
  loadAllSessions,
  loadAllSessionsBatched,
  loadFile,
  loadMissingFiles,
  loadOutbox,
  removeMissingFiles,
  removeOutbox,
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
  resolveSessions,
  sessionFileIds,
  type DeleteOp,
  type Manifest,
  type Tombstones,
} from './merge.js'
import { getObject, listObjects, putObject, putObjectChunked, type S3Config } from './s3.js'
import { publishDevice, wipeLocal } from './audit.js'
import { isSealed, openJson, sealJson } from './seal.js'
import { runPool } from '../../utils/pool.js'
import { syncSettings as syncSettingsObject } from './settingsSync.js'
import {
  readDeleteFloor,
  readTombstones,
  removeTombstones,
  setDeleteFloor,
  setTombstoneListener,
  writeTombstones,
} from './tombstones.js'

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
/** 桶里没有的附件多久之后重试；期间不再请求，避免每轮同步都刷一遍 404 */
const MISSING_TTL = 7 * 24 * 60 * 60 * 1000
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

type RemoteSession = { owner: string; lastModified: number }

type Remote = {
  manifests: Manifest[]
  deletes: { id: string; at: number }[]
  /** 旧版整包快照里的会话，仅用于迁移 */
  legacy: Session[]
  /** 云端已有的附件 id：上传前用它跳过已存在的，不再逐个 HEAD */
  files: Set<string>
  /** 云端的所有会话内容对象：清单丢失或坏掉时靠它把会话找回来 */
  sessions: Map<string, RemoteSession>
  /** 清单与指令的解析缓存：拉取阶段对未变化的对象直接复用 */
  manifestsByKey: Map<string, { lastModified: number; manifest: Manifest }>
  deletesByKey: Map<string, { lastModified: number; deletes: { id: string; at: number }[] }>
}

/**
 * 扫描云端：一次列表拿到清单、指令与已有附件，再进行差集上传。
 * 第二轮（拉取）传入上一轮结果，未变化的清单与指令不再重复下载。
 */
const readRemote = async (config: S3Config, reuse?: Remote): Promise<Remote> => {
  // 整个前缀只列一次，再按 devices/、ops/、files/ 分流，避免每类各发一次 LIST
  const objects = await listObjects(config, config.prefix)
  const devicePrefix = `${config.prefix}${DEVICES}`
  const opPrefix = `${config.prefix}${OPS}`
  const filePrefix = `${config.prefix}${FILES}`
  const deviceObjects = objects.filter((object) => object.key.startsWith(devicePrefix))
  const manifestObjects = deviceObjects.filter((object) => object.key.endsWith(`/${MANIFEST}`))
  report('read', 0, manifestObjects.length)
  const manifests: Manifest[] = []
  const manifestsByKey = new Map<string, { lastModified: number; manifest: Manifest }>()
  for (const [index, object] of manifestObjects.entries()) {
    const cached = reuse?.manifestsByKey.get(object.key)
    if (cached && cached.lastModified === object.lastModified) {
      manifests.push(cached.manifest)
      manifestsByKey.set(object.key, cached)
    } else {
      const blob = await getObject(config, object.key)
      if (blob) {
        try {
          const manifest = parseManifest(JSON.parse(await blob.text()))
          if (manifest) {
            manifests.push(manifest)
            manifestsByKey.set(object.key, { lastModified: object.lastModified, manifest })
          }
        } catch {
          // 单个清单损坏不影响其他设备
        }
      }
    }
    report('read', index + 1, manifestObjects.length)
  }

  const legacy: Session[] = []
  if (!manifests.length && !reuse) {
    for (const object of deviceObjects) {
      const rest = object.key.slice(devicePrefix.length)
      if (!rest || rest.includes('/') || !rest.endsWith('.json')) {
        continue
      }
      const blob = await getObject(config, object.key)
      if (!blob) {
        continue
      }
      try {
        const snapshot = parseSnapshot(await openJson(config, JSON.parse(await blob.text())))
        if (snapshot) {
          legacy.push(...snapshot.sessions)
        }
      } catch {
        // 忽略损坏的旧快照
      }
    }
  }

  const deletes: { id: string; at: number }[] = []
  const deletesByKey = new Map<
    string,
    { lastModified: number; deletes: { id: string; at: number }[] }
  >()
  for (const object of objects) {
    if (!object.key.startsWith(opPrefix)) {
      continue
    }
    const cached = reuse?.deletesByKey.get(object.key)
    if (cached && cached.lastModified === object.lastModified) {
      deletes.push(...cached.deletes)
      deletesByKey.set(object.key, cached)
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
        deletesByKey.set(object.key, { lastModified: object.lastModified, deletes: op.deletes })
      }
    } catch {
      // 忽略损坏的指令
    }
  }

  const files = new Set(reuse?.files ?? [])
  if (!reuse) {
    for (const object of objects) {
      if (object.key.startsWith(filePrefix)) {
        files.add(object.key.slice(filePrefix.length))
      }
    }
  }
  // 会话内容对象：devices/<设备>/sessions/<会话 id>.json，同一个会话取最新的一份
  const sessions = new Map<string, RemoteSession>()
  for (const object of deviceObjects) {
    const parts = object.key.slice(devicePrefix.length).split('/')
    if (
      parts.length !== 3 ||
      parts[1] !== SESSIONS.replace(/\/$/, '') ||
      !parts[2].endsWith('.json')
    ) {
      continue
    }
    const id = parts[2].slice(0, -'.json'.length)
    const current = sessions.get(id)
    if (!current || object.lastModified > current.lastModified) {
      sessions.set(id, { owner: parts[0], lastModified: object.lastModified })
    }
  }
  return { manifests, deletes, legacy, files, sessions, manifestsByKey, deletesByKey }
}

/** 连接参数是否一致：中途被改动时本轮立即停下，避免把旧配置的写入混进新目标 */
const sameConfig = (left: S3Config | null, right: S3Config | null): boolean => {
  if (!left || !right) {
    return left === right
  }
  return (
    left.endpoint === right.endpoint &&
    left.region === right.region &&
    left.bucket === right.bucket &&
    left.accessKey === right.accessKey &&
    left.secretKey === right.secretKey &&
    left.prefix === right.prefix &&
    left.pathStyle === right.pathStyle
  )
}

/** 上传附件：已有的一律跳过，只补本地新增的 */
const pushFiles = async (
  config: S3Config,
  sessions: Session[],
  existing: Set<string>,
  concurrency: number,
  disconnected: () => boolean
): Promise<void> => {
  const pending: string[] = []
  for (const id of sessionFileIds(sessions)) {
    if (!existing.has(id) && (await hasFile(id))) {
      pending.push(id)
    }
  }
  if (!pending.length) {
    return
  }
  report('files', 0, pending.length)
  let done = 0
  await runPool(pending, concurrency, async (id) => {
    if (disconnected()) {
      return
    }
    const blob = await loadFile(id)
    if (blob) {
      await putObjectChunked(
        config,
        `${config.prefix}${FILES}${id}`,
        blob,
        blob.type || 'application/octet-stream',
        concurrency
      )
      existing.add(id)
    }
    done += 1
    report('files', done, pending.length)
  })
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

/**
 * 把发件箱里的删除指令上传；删除后立即调用，也用于每轮同步补发。
 * 只有上传成功才移除条目：失败就留在 IndexedDB，直到成功或目标会话已不存在。
 */
let flushing: Promise<void> | null = null

export const flushDeletes = (): Promise<void> => {
  flushing ??= (async () => {
    const config = syncConfig()
    if (!config) {
      return
    }
    const all = await loadOutbox()
    if (!all.length) {
      return
    }
    // 会话仍在本地说明它已经被拉回或恢复，这条删除指令已经过期：
    // 继续上传会让本机和其他设备再次把它删掉
    const localIds = new Set((await loadAllSessions()).map((session) => session.id))
    const revived = all.filter((entry) => localIds.has(entry.id))
    if (revived.length) {
      const ids = revived.map((entry) => entry.id)
      await removeOutbox(ids)
      removeTombstones(ids)
    }
    const pending = all.filter((entry) => !localIds.has(entry.id))
    if (!pending.length) {
      return
    }
    const me = deviceId()
    const op: DeleteOp = {
      version: 1,
      deviceId: me,
      at: Date.now(),
      deletes: pending.map((entry) => ({ id: entry.id, at: entry.at })),
    }
    await putObject(
      config,
      `${config.prefix}${OPS}${me}/${op.at}-${crypto.randomUUID()}.json`,
      encoder.encode(JSON.stringify(op)),
      'application/json'
    )
    await removeOutbox(pending.map((entry) => entry.id))
  })().finally(() => {
    flushing = null
  })
  return flushing
}

const ACTIVITY_KEY = 'chat-demo:activity-at-migrated'

const lastActivityAt = (session: Session): number =>
  session.messages.reduce(
    (last, message) => Math.max(last, message.createdAt || 0),
    session.createdAt
  )

/** 找出展示时间被恢复操作抬高的会话，把展示时间还原到最后一条消息 */
const activityRepairs = (sessions: Session[], now: number): Session[] => {
  let index = 0
  return sessions
    .filter((session) => session.activityAt === undefined)
    .map((session) => ({ session, last: lastActivityAt(session) }))
    .filter(({ session, last }) => last < session.updatedAt - 60_000)
    .map(({ session, last }) => ({
      ...session,
      activityAt: last,
      updatedAt: now + (index += 1),
    }))
}

/**
 * 一次性修复：恢复功能曾把 updatedAt 抬到恢复时刻，列表时间会全部变成当天。
 * 这里把展示时间还原到最后一条消息，updatedAt 仍抬到现在以便同步上传。
 */
const repairActivityTimes = async (sessions: Session[]): Promise<Session[]> => {
  try {
    if (localStorage.getItem(ACTIVITY_KEY) === 'true') {
      return sessions
    }
  } catch {
    return sessions
  }
  const repaired = activityRepairs(sessions, Date.now())
  if (repaired.length) {
    await saveSessions(repaired)
    await refreshAfterSync()
  }
  try {
    localStorage.setItem(ACTIVITY_KEY, 'true')
  } catch {
    // 存储不可用时下次再试
  }
  return repaired.length ? loadAllSessions() : sessions
}

const run = async (config: S3Config): Promise<void> => {
  const settings = useSettings.getState()
  /** 恢复模式：只从云端下载并覆盖本地，本轮不写任何对象 */
  const restore = settings.syncRestore
  /** 关闭并发传输时一律逐个；极速传输优先于普通并发数 */
  const concurrency = !settings.syncParallel
    ? 1
    : settings.syncTurbo
      ? settings.syncTurboConcurrency
      : settings.syncConcurrency
  /** 恢复会话时记下的下限：更早的云端删除指令不再生效 */
  const deleteFloor = readDeleteFloor()
  /** 连接参数里被改动的字段名，仅用于提示，不含具体值 */
  const configDiff = (): string[] => {
    const next = syncConfig()
    if (!next) {
      return ['<配置不完整>']
    }
    return (Object.keys(config) as (keyof S3Config)[]).filter((key) => config[key] !== next[key])
  }
  const halt = (error: string | null = null): void => {
    useSyncStatus.setState({ syncing: false, phase: null, done: 0, total: 0, error })
  }
  /** 写操作前确认连接参数没被改：改了立即停，等下一轮用新配置 */
  const changed = (): boolean => {
    if (sameConfig(syncConfig(), config)) {
      return false
    }
    const fields = configDiff()
    halt(`连接信息已变更，本轮同步已停止（${fields.join('/') || '配置不完整'}）`)
    return true
  }
  useSyncStatus.setState({ syncing: true, error: null, phase: null, done: 0, total: 0 })
  // 先把「同步中」画出来再开始整库读取：状态与旋转图标不会等到读库结束才出现
  await new Promise((resolve) => setTimeout(resolve, 0))
  try {
    const me = deviceId()
    // 设备审计：先投递身份，再看自己的协议文件；被踢出就立即清空本机并停止同步
    try {
      const protocol = await publishDevice(config, me, restore)
      if (protocol?.kicked) {
        useSyncStatus.setState({
          syncing: false,
          phase: null,
          error: '本机已被移出协同存储，正在清除本地会话与密钥',
        })
        await wipeLocal()
        return
      }
    } catch {
      // 审计写入失败不影响会话同步
    }
    // 分批读取：每批之间让出主线程，避免整库反序列化在同一帧里把动画与输入卡住
    let local = await loadAllSessionsBatched()
    local = await repairActivityTimes(local)
    // 会话重新出现在本地（从别的设备拉回、导入或恢复）时，旧的删除记录不再适用：
    // 否则下一轮会把刚上传的内容当成待删除，甚至把删除指令发给其他设备
    const restoredTombstones = readTombstones()
    const restoredIds = local
      .filter((session) => restoredTombstones[session.id] !== undefined)
      .map((session) => session.id)
    if (restoredIds.length) {
      removeTombstones(restoredIds)
      await removeOutbox(restoredIds)
    }
    const first = await readRemote(config)
    if (changed()) {
      return
    }
    // 设置项同步：按角色只接收或只上传，失败不影响会话同步
    // 恢复模式只下载，设置也以云端为准、不写回
    if (settings.syncSettings || settings.settingsSource) {
      try {
        await syncSettingsObject(config, me, restore)
      } catch {
        // 设置对象损坏或权限不足时跳过，下一轮再试
      }
    }

    // 旧版整包快照：先把里面较新的会话落到本地，再按新布局上传一次
    // 恢复模式下云端就是准，旧快照里的会话一律覆盖本地
    if (first.legacy.length) {
      const localById = new Map(local.map((session) => [session.id, session]))
      const migrated = first.legacy.filter((session) => {
        if (restore) {
          return true
        }
        const existing = localById.get(session.id)
        return !existing || session.updatedAt > existing.updatedAt
      })
      if (migrated.length) {
        await saveSessions(migrated)
        local = await loadAllSessionsBatched()
        await refreshAfterSync()
      }
    }

    const remoteDeletes: Tombstones = {}
    for (const item of first.deletes) {
      if (item.at <= deleteFloor) {
        continue
      }
      remoteDeletes[item.id] = Math.max(remoteDeletes[item.id] ?? 0, item.at)
    }
    writeTombstones(mergeTombstones(readTombstones(), remoteDeletes))
    // 发件箱里对应的会话若在本地和任何设备清单里都不存在，就没有可删的目标，直接结束事务
    const known = new Set(local.map((session) => session.id))
    for (const item of first.manifests) {
      for (const entry of item.sessions) {
        known.add(entry.id)
      }
    }
    const stale = (await loadOutbox()).filter((entry) => !known.has(entry.id))
    if (stale.length) {
      await removeOutbox(stale.map((entry) => entry.id))
    }
    const tombstones = readTombstones()
    const mode = restore ? 'restore' : 'merge'
    const resolution = resolveSessions(me, local, first.manifests, tombstones, mode)

    // 上传前扫描：只传本地更新过的会话，内容先传、清单后传
    // 恢复模式只下载，整段上传（含附件、删除指令与清单）都跳过
    if (!restore) {
      const pushTotal = resolution.upload.length + 1
      report('push', 0, pushTotal)
      let pushed = 0
      await runPool(resolution.upload, concurrency, async (session) => {
        if (changed()) {
          return
        }
        await putObject(
          config,
          `${config.prefix}${DEVICES}${me}/${SESSIONS}${session.id}.json`,
          encoder.encode(JSON.stringify(await sealJson(config, { version: 1, session }))),
          'application/json'
        )
        pushed += 1
        report('push', pushed, pushTotal)
      })
      if (changed()) {
        return
      }
      report('push', pushTotal, pushTotal)
      await pushFiles(config, local, first.files, concurrency, changed)
      if (changed()) {
        return
      }
      await flushDeletes()
      if (changed()) {
        return
      }
    }

    // 再拉取：云端可能刚被其他设备更新，复用上一轮扫描结果，只下载变化的部分
    const second = await readRemote(config, first)
    const remoteDeletes2: Tombstones = {}
    for (const item of second.deletes) {
      if (item.at <= deleteFloor) {
        continue
      }
      remoteDeletes2[item.id] = Math.max(remoteDeletes2[item.id] ?? 0, item.at)
    }
    writeTombstones(mergeTombstones(tombstones, remoteDeletes2))
    const pulled = resolveSessions(me, local, second.manifests, readTombstones(), mode)

    // 清单丢了或坏掉时，按云端的会话对象把会话找回来：不覆盖本地已有的，也不复活已删除的
    const indexed = new Set(
      second.manifests.flatMap((item) => item.sessions.map((entry) => entry.id))
    )
    const localIds = new Set(local.map((session) => session.id))
    const tombstonesNow = readTombstones()
    const recover: { id: string; owner: string }[] = []
    for (const [id, info] of second.sessions) {
      if (indexed.has(id) || localIds.has(id)) {
        continue
      }
      if (info.lastModified > 0 && (tombstonesNow[id] ?? 0) >= info.lastModified) {
        continue
      }
      recover.push({ id, owner: info.owner })
    }
    const pullList: { id: string; owner: string }[] = []
    const queued = new Set<string>()
    const addPull = (id: string, owner: string) => {
      if (!queued.has(id)) {
        queued.add(id)
        pullList.push({ id, owner })
      }
    }
    for (const item of pulled.pull) {
      addPull(item.id, item.owner)
    }
    for (const item of recover) {
      addPull(item.id, item.owner)
    }
    // 恢复模式不看时间戳，云端有的会话对象一律重拉一遍
    if (restore) {
      for (const [id, info] of second.sessions) {
        addPull(id, info.owner)
      }
    }

    let total = pullList.length
    report('download', 0, total)
    let done = 0
    const restored: string[] = []
    /** 本轮真正落地的会话：核对与重试用它，不再整库重读 */
    const saved = new Set<string>()
    const pull = async (list: { id: string; owner: string }[]): Promise<void> => {
      await runPool(list, concurrency, async (item) => {
        const blob = await getObject(
          config,
          `${config.prefix}${DEVICES}${item.owner}/${SESSIONS}${item.id}.json`
        )
        if (blob) {
          try {
            const raw = JSON.parse(await blob.text()) as unknown
            const payload = (await openJson(config, raw)) as { session?: unknown } | null
            const session = payload?.session as Session | undefined
            if (session?.id) {
              await saveSessions([session])
              saved.add(session.id)
              if (restore) {
                restored.push(session.id)
              }
              // 旧版明文：本机自己写的那份就地换成加密格式
              if (!restore && item.owner === me && !isSealed(raw)) {
                await putObject(
                  config,
                  `${config.prefix}${DEVICES}${item.owner}/${SESSIONS}${item.id}.json`,
                  encoder.encode(JSON.stringify(await sealJson(config, { version: 1, session }))),
                  'application/json'
                )
              }
            }
          } catch {
            // 单个会话损坏不影响其他会话
          }
        }
        done += 1
        report('download', done, total)
      })
    }
    await pull(pullList)

    // 拉完核对一遍：该有的会话没落地就再补一次，仍失败就明确提示，而不是当作已完成
    let pullFailed = 0
    if (pullList.length) {
      const missing = pullList.filter((item) => !saved.has(item.id))
      if (missing.length) {
        done = 0
        total = missing.length
        report('download', 0, total)
        await pull(missing)
        pullFailed = missing.filter((item) => !saved.has(item.id)).length
      }
    }

    // 恢复模式下云端内容已经落地：本机的删除记录与待发指令不再适用于这些会话
    if (restored.length) {
      removeTombstones(restored)
      await removeOutbox(restored)
    }

    if (pulled.remove.length) {
      const localIds = new Set(local.map((session) => session.id))
      const removable = pulled.remove.filter((id) => localIds.has(id))
      if (removable.length) {
        await deleteSessions(removable)
      }
    }

    // 清单最后写：救回来的会话按真实更新时间登记，下一轮才不会重复下载
    const finalLocal = new Map(
      (await loadAllSessionsBatched()).map((session) => [session.id, session])
    )
    if (!restore) {
      const entries = new Map(pulled.entries.map((entry) => [entry.id, entry]))
      for (const item of recover) {
        const session = finalLocal.get(item.id)
        if (session) {
          entries.set(item.id, { id: session.id, updatedAt: session.updatedAt, owner: item.owner })
        }
      }
      if (changed()) {
        return
      }
      const manifest: Manifest = {
        version: 2,
        deviceId: me,
        updatedAt: Date.now(),
        sessions: [...entries.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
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
    }

    // 附件：只下扫描里确实存在的；本地缺、桶里也没有的连请求都不发
    const after = [...finalLocal.values()]
    const now = Date.now()
    const marked = await loadMissingFiles()
    // 过期记录重试；桶里已经有的一律清掉记录，恢复正常下载
    const drop = marked
      .filter((entry) => now - entry.at > MISSING_TTL || first.files.has(entry.id))
      .map((entry) => entry.id)
    if (drop.length) {
      await removeMissingFiles(drop)
    }
    const skip = new Set(
      marked
        .filter((entry) => now - entry.at <= MISSING_TTL && !first.files.has(entry.id))
        .map((entry) => entry.id)
    )
    const missing = (await missingFileIds(after)).filter(
      (id) => first.files.has(id) && !skip.has(id)
    )
    if (missing.length) {
      total += missing.length
      report('download', done, total)
      const absent: string[] = []
      await runPool(missing, concurrency, async (id) => {
        const blob = await getObject(config, `${config.prefix}${FILES}${id}`)
        if (blob) {
          await saveFiles([{ id, blob }])
        } else {
          absent.push(id)
        }
        done += 1
        report('download', done, total)
      })
      if (absent.length) {
        await addMissingFiles(absent.map((id) => ({ id, at: now })))
      }
    }

    if (pulled.pull.length || pulled.remove.length || recover.length) {
      await refreshAfterSync()
    }
    useSyncStatus.setState({
      syncing: false,
      phase: null,
      done: 0,
      total: 0,
      lastSyncAt: Date.now(),
      // 有会话没拉到就说清楚，下一次同步会继续补
      error: pullFailed > 0 ? `有 ${pullFailed} 个会话未拉取成功，下次同步会重试` : null,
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
/** 本轮用的连接参数：跑的过程中被改过，就在本轮收尾后立刻用新参数重来 */
let runningConfig: S3Config | null = null
let queued = false

/** 立即同步：先合并推送，再拉取；同一时间只跑一轮 */
export const syncNow = (): Promise<void> => {
  const config = syncConfig()
  if (running) {
    if (!sameConfig(config, runningConfig)) {
      queued = true
    }
    return running
  }
  if (!config) {
    return Promise.resolve()
  }
  runningConfig = config
  running = run(config).finally(() => {
    running = null
    runningConfig = null
    if (queued) {
      queued = false
      void syncNow()
    }
  })
  return running
}

/**
 * 从云端恢复会话：清掉本机删除记录，并忽略此刻之前的云端删除指令，再重新拉取。
 * 取回的会话若比删除指令还旧，会把更新时间抬到本次恢复之后重新上传，
 * 这样其他设备即使仍读到旧指令也不会再删掉它们。
 */
export const recoverFromCloud = async (): Promise<void> => {
  if (running) {
    await running
  }
  const at = Date.now()
  setDeleteFloor(at)
  writeTombstones({})
  await removeOutbox((await loadOutbox()).map((entry) => entry.id))
  await syncNow()
  const local = await loadAllSessions()
  const repaired = activityRepairs(local, at)
  if (repaired.length) {
    await saveSessions(repaired)
    await refreshAfterSync()
    await syncNow()
  }
}

// 删除等操作落墓碑时立刻把指令发出去，不等下一轮同步
setTombstoneListener(() => {
  void flushDeletes().catch(() => {
    // 发送失败留给下一轮同步补发
  })
})
