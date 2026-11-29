import { applySyncedSettings, syncedSettings, useSettings } from '../settings.js'
import { getObject, putObject, type S3Config } from './s3.js'

/** 设置快照对象：云端只有一份，按 updatedAt 取新 */
type SettingsPayload = {
  version: 1
  deviceId: string
  updatedAt: number
  values: Record<string, string>
}

/** 云端设置对象，与 devices/、files/ 同级 */
const FILE = 'settings.json'
/** 本机记录：上次同步出去的设置与时间点 */
const META_KEY = 'chat-demo:settings-sync-meta'
const encoder = new TextEncoder()

/** 正在应用远端设置：期间不把变化当成新的本机修改 */
let applying = false

const readMeta = (): { updatedAt: number; values: Record<string, string> } | null => {
  try {
    const raw = localStorage.getItem(META_KEY)
    if (!raw) {
      return null
    }
    const value = JSON.parse(raw) as { updatedAt?: unknown; values?: unknown }
    if (typeof value.updatedAt !== 'number' || typeof value.values !== 'object' || !value.values) {
      return null
    }
    const values: Record<string, string> = {}
    for (const [key, item] of Object.entries(value.values)) {
      if (typeof item === 'string') {
        values[key] = item
      }
    }
    return { updatedAt: value.updatedAt, values }
  } catch {
    return null
  }
}

const writeMeta = (updatedAt: number, values: Record<string, string>) => {
  try {
    localStorage.setItem(META_KEY, JSON.stringify({ updatedAt, values }))
  } catch {
    // 存储不可用时只影响下一次比较，不影响同步本身
  }
}

/** 键序无关的内容指纹，用来判断两份设置是否真的不同 */
const fingerprint = (values: Record<string, string>): string =>
  JSON.stringify(
    Object.keys(values)
      .sort()
      .map((key) => [key, values[key]])
  )

const parsePayload = (value: unknown): SettingsPayload | null => {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const payload = value as Partial<SettingsPayload>
  if (
    payload.version !== 1 ||
    typeof payload.updatedAt !== 'number' ||
    typeof payload.values !== 'object' ||
    payload.values === null
  ) {
    return null
  }
  const values: Record<string, string> = {}
  for (const [key, item] of Object.entries(payload.values)) {
    if (typeof item === 'string') {
      values[key] = item
    }
  }
  return {
    version: 1,
    deviceId: typeof payload.deviceId === 'string' ? payload.deviceId : '',
    updatedAt: payload.updatedAt,
    values,
  }
}

/**
 * 设置项有改动时记下时间点。
 * 第一次参与同步只建基线（时间点为 0），云端已有设置时以云端为准，避免刚打开开关就覆盖别人。
 */
export const noteSettingsChange = (): void => {
  if (applying || !useSettings.getState().syncSettings) {
    return
  }
  const values = syncedSettings()
  const meta = readMeta()
  if (!meta) {
    writeMeta(0, values)
    return
  }
  if (fingerprint(meta.values) === fingerprint(values)) {
    return
  }
  writeMeta(Date.now(), values)
}

/**
 * 一轮同步里的设置同步：云端更新就应用，本机更新就上传。
 * 只在本机打开「同步本机设置」时参与；API Key 与协同连接信息不在同步范围内。
 * 恢复模式下云端为准：只应用云端设置，不写回。
 */
export const syncSettings = async (
  config: S3Config,
  deviceId: string,
  restore = false
): Promise<void> => {
  if (!useSettings.getState().syncSettings) {
    return
  }
  const key = `${config.prefix}${FILE}`
  const blob = await getObject(config, key)
  let remote: SettingsPayload | null = null
  if (blob) {
    try {
      remote = parsePayload(JSON.parse(await blob.text()))
    } catch {
      remote = null
    }
  }
  if (restore) {
    if (!remote) {
      return
    }
    if (fingerprint(remote.values) !== fingerprint(syncedSettings())) {
      applying = true
      try {
        applySyncedSettings(remote.values)
      } finally {
        applying = false
      }
    }
    writeMeta(remote.updatedAt, remote.values)
    return
  }
  const meta = readMeta() ?? { updatedAt: 0, values: syncedSettings() }
  if (remote && remote.updatedAt > meta.updatedAt) {
    applying = true
    try {
      applySyncedSettings(remote.values)
    } finally {
      applying = false
    }
    writeMeta(remote.updatedAt, remote.values)
    return
  }
  if (remote && remote.updatedAt === meta.updatedAt) {
    // 同一时间点但内容不同（时钟相同或对象被改过）：以云端为准，两边最终一致
    if (fingerprint(remote.values) !== fingerprint(meta.values)) {
      applying = true
      try {
        applySyncedSettings(remote.values)
      } finally {
        applying = false
      }
      writeMeta(remote.updatedAt, remote.values)
    }
    return
  }
  const updatedAt = meta.updatedAt || Date.now()
  const values = syncedSettings()
  writeMeta(updatedAt, values)
  await putObject(
    config,
    key,
    encoder.encode(JSON.stringify({ version: 1, deviceId, updatedAt, values })),
    'application/json'
  )
}
