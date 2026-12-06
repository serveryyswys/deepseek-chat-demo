import { applySyncedSettings, ENCRYPTED_KEYS, syncedSettings, useSettings } from '../settings.js'
import { decryptValue, encryptValue } from './crypto.js'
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

/**
 * 敏感的设置项（对话 / 图片生成的 API Key）上传前加密。
 * 解不开的值（换了存储凭据）直接丢掉，保留本机原值，不影响其他设置。
 */
const encode = async (
  config: S3Config,
  values: Record<string, string>
): Promise<Record<string, string>> => {
  const encoded: Record<string, string> = { ...values }
  for (const key of ENCRYPTED_KEYS) {
    const plain = encoded[key]
    if (typeof plain === 'string' && plain !== '') {
      encoded[key] = await encryptValue(config, plain)
    }
  }
  return encoded
}

const decode = async (
  config: S3Config,
  values: Record<string, string>
): Promise<Record<string, string>> => {
  const dropped = new Set<string>()
  const decoded: Record<string, string> = { ...values }
  for (const key of ENCRYPTED_KEYS) {
    const value = decoded[key]
    if (typeof value !== 'string') {
      continue
    }
    const plain = await decryptValue(config, value)
    if (plain === null) {
      dropped.add(key)
    } else {
      decoded[key] = plain
    }
  }
  if (dropped.size === 0) {
    return decoded
  }
  return Object.fromEntries(Object.entries(decoded).filter(([key]) => !dropped.has(key)))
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
 * 只有「配置项源」需要记录：只接收的设备不上传设置，改时间点只会让本机看起来更新。
 * 第一次参与同步只建基线（时间点为 0），云端已有设置时以云端为准，避免刚打开开关就覆盖别人。
 */
export const noteSettingsChange = (): void => {
  if (applying || !useSettings.getState().settingsSource) {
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
 * 一轮同步里的设置同步：接收与上传按角色分开，避免不同设备的设置页互相覆盖。
 * - 「参与设置同步」只接收：云端更新就应用，本机改动不上传；
 * - 「设置为配置项源」只上传：本机设置写成云端配置，不应用云端，别的设备也盖不掉它。
 * API Key 与协同连接信息不在同步范围内；恢复模式下云端为准，只应用云端设置，不写回。
 */
export const syncSettings = async (
  config: S3Config,
  deviceId: string,
  restore = false
): Promise<void> => {
  const { syncSettings: receive, settingsSource: source } = useSettings.getState()
  if (!receive && !source) {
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
  // 云端的密钥项是密文，比较与应用都用解密后的明文
  const remoteValues = remote ? await decode(config, remote.values) : null
  if (restore) {
    if (!remote || !remoteValues) {
      return
    }
    if (fingerprint(remoteValues) !== fingerprint(syncedSettings())) {
      applying = true
      try {
        applySyncedSettings(remoteValues)
      } finally {
        applying = false
      }
    }
    writeMeta(remote.updatedAt, remoteValues)
    return
  }

  // 配置项源：只上传。云端内容不当准，别的设备也改不掉本机设置
  if (source) {
    const values = syncedSettings()
    if (remote && remoteValues && fingerprint(remoteValues) === fingerprint(values)) {
      const meta = readMeta()
      if (!meta || meta.updatedAt !== remote.updatedAt) {
        writeMeta(remote.updatedAt, values)
      }
      return
    }
    // 时间点始终压过云端，接收方下一轮就能拿到这份配置
    const updatedAt = Math.max(Date.now(), (remote?.updatedAt ?? 0) + 1)
    writeMeta(updatedAt, values)
    const payload = await encode(config, values)
    await putObject(
      config,
      key,
      encoder.encode(JSON.stringify({ version: 1, deviceId, updatedAt, values: payload })),
      'application/json'
    )
    return
  }

  // 只接收：云端有更新就应用；本机改动不写回云端
  if (!remote || !remoteValues) {
    return
  }
  const meta = readMeta() ?? { updatedAt: 0, values: syncedSettings() }
  if (remote.updatedAt > meta.updatedAt) {
    applying = true
    try {
      applySyncedSettings(remoteValues)
    } finally {
      applying = false
    }
    writeMeta(remote.updatedAt, remoteValues)
    return
  }
  if (remote.updatedAt === meta.updatedAt) {
    // 同一时间点但内容不同（时钟相同或对象被改过）：以云端为准，两边最终一致
    if (fingerprint(remoteValues) !== fingerprint(meta.values)) {
      applying = true
      try {
        applySyncedSettings(remoteValues)
      } finally {
        applying = false
      }
    }
    writeMeta(remote.updatedAt, remoteValues)
  }
}
