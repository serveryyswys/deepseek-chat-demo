import { encryptValue, decryptValue } from './crypto.js'
import { getObject, listObjects, putObject, type S3Config } from './s3.js'
import { useSettings } from '../settings.js'

/**
 * 设备审计：每台设备向云端投递自己的身份与协议文件。
 * - audit/devices/{id}.json：身份（浏览器名称不看 UA、IP、首次与最近上传时间）
 * - audit/protocol/{id}.json：协议文件，被踢出后 kicked 为真
 * - audit/admin.json：管理密钥的密文，用于踢出其他设备时校验
 * 接入不校验管理密钥；只有踢出设备才需要。
 */
const AUDIT = 'audit/'
const encoder = new TextEncoder()

export type DeviceRecord = {
  id: string
  name: string
  platform: string
  ip: string
  createdAt: number
  lastSeenAt: number
}

export type ProtocolRecord = {
  version: 1
  deviceId: string
  name: string
  kicked: boolean
  kickedAt: number | null
  /** 执行踢出的设备 id */
  issuer: string | null
  updatedAt: number
}

const devicePath = (config: S3Config, id: string) => `${config.prefix}${AUDIT}devices/${id}.json`
const protocolPath = (config: S3Config, id: string) => `${config.prefix}${AUDIT}protocol/${id}.json`
const adminPath = (config: S3Config) => `${config.prefix}${AUDIT}admin.json`

/** 浏览器名称：优先用 Client Hints 的品牌，其次按特性判断，不使用 UA 字符串 */
export const browserName = (): string => {
  const brands = (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } })
    .userAgentData?.brands
  const real = brands?.map((item) => item.brand).find((name) => !/Not.?A.?Brand/i.test(name))
  if (real) {
    return real.replace('Google ', '').replace('Microsoft ', '')
  }
  if (typeof (window as Window & { msSaveBlob?: unknown }).msSaveBlob !== 'undefined') {
    return 'Edge'
  }
  if (typeof (window as Window & { chrome?: unknown }).chrome !== 'undefined') {
    return 'Chrome'
  }
  if (typeof CSS !== 'undefined' && CSS.supports('-moz-appearance', 'none')) {
    return 'Firefox'
  }
  if (typeof CSS !== 'undefined' && CSS.supports('-webkit-hyphens', 'auto')) {
    return 'Safari'
  }
  return '未知浏览器'
}

const platformName = (): string => {
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } })
    .userAgentData?.platform
  if (platform) {
    return platform
  }
  return navigator.platform || '未知系统'
}

/** 公网 IP：取不到就留空，不影响同步 */
let cachedIp = ''
export const publicIp = async (): Promise<string> => {
  if (cachedIp) {
    return cachedIp
  }
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 3000)
    const response = await fetch('https://api.ipify.org?format=json', { signal: controller.signal })
    clearTimeout(timer)
    const body = (await response.json()) as { ip?: unknown }
    cachedIp = typeof body.ip === 'string' ? body.ip : ''
  } catch {
    cachedIp = ''
  }
  return cachedIp
}

const readJson = async (config: S3Config, key: string): Promise<unknown> => {
  const blob = await getObject(config, key)
  if (!blob) {
    return null
  }
  try {
    return JSON.parse(await blob.text())
  } catch {
    return null
  }
}

const writeJson = async (config: S3Config, key: string, value: unknown): Promise<void> => {
  await putObject(config, key, encoder.encode(JSON.stringify(value)), 'application/json')
}

export const readProtocol = async (
  config: S3Config,
  id: string
): Promise<ProtocolRecord | null> => {
  const raw = (await readJson(config, protocolPath(config, id))) as ProtocolRecord | null
  if (!raw || typeof raw.deviceId !== 'string') {
    return null
  }
  return {
    version: 1,
    deviceId: raw.deviceId,
    name: typeof raw.name === 'string' ? raw.name : '',
    kicked: raw.kicked === true,
    kickedAt: typeof raw.kickedAt === 'number' ? raw.kickedAt : null,
    issuer: typeof raw.issuer === 'string' ? raw.issuer : null,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
  }
}

/**
 * 投递本机身份与协议文件；返回本机的协议文件状态。
 * 恢复模式不写任何对象，只读。
 */
export const publishDevice = async (
  config: S3Config,
  id: string,
  restore = false
): Promise<ProtocolRecord | null> => {
  const protocol = await readProtocol(config, id)
  if (protocol?.kicked) {
    return protocol
  }
  if (restore) {
    return protocol
  }
  const now = Date.now()
  const existing = (await readJson(config, devicePath(config, id))) as DeviceRecord | null
  const ip = await publicIp()
  const record: DeviceRecord = {
    id,
    name: browserName(),
    platform: platformName(),
    ip: ip || (typeof existing?.ip === 'string' ? existing.ip : ''),
    createdAt: typeof existing?.createdAt === 'number' ? existing.createdAt : now,
    lastSeenAt: now,
  }
  await writeJson(config, devicePath(config, id), record)
  const next: ProtocolRecord = {
    version: 1,
    deviceId: id,
    name: record.name,
    kicked: false,
    kickedAt: null,
    issuer: null,
    updatedAt: now,
  }
  await writeJson(config, protocolPath(config, id), next)
  return next
}

export type AuditSnapshot = {
  devices: DeviceRecord[]
  protocols: Map<string, ProtocolRecord>
}

/** 审计面板的数据：设备身份与各设备的协议状态 */
export const readAudit = async (config: S3Config): Promise<AuditSnapshot> => {
  const base = `${config.prefix}${AUDIT}`
  const objects = (await listObjects(config, base)).filter(
    (object) => object.key.startsWith(`${base}devices/`) && object.key.endsWith('.json')
  )
  const devices: DeviceRecord[] = []
  const protocols = new Map<string, ProtocolRecord>()
  for (const object of objects) {
    const raw = (await readJson(config, object.key)) as DeviceRecord | null
    if (!raw || typeof raw.id !== 'string') {
      continue
    }
    devices.push({
      id: raw.id,
      name: typeof raw.name === 'string' ? raw.name : '未知设备',
      platform: typeof raw.platform === 'string' ? raw.platform : '',
      ip: typeof raw.ip === 'string' ? raw.ip : '',
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
      lastSeenAt: typeof raw.lastSeenAt === 'number' ? raw.lastSeenAt : 0,
    })
    const protocol = await readProtocol(config, raw.id)
    if (protocol) {
      protocols.set(raw.id, protocol)
    }
  }
  return { devices: devices.sort((a, b) => b.lastSeenAt - a.lastSeenAt), protocols }
}

/** 管理密钥只在云端存密文；本机留一份明文便于直接校验 */
export const saveAdminKey = async (config: S3Config, key: string): Promise<void> => {
  await writeJson(config, adminPath(config), {
    version: 1,
    cipher: await encryptValue(config, key),
    updatedAt: Date.now(),
  })
}

/**
 * 校验管理密钥：本机设置过就直接比，否则解开云端的密文再比。
 * 都取不到时视为不通过，避免空密钥放行。
 */
export const verifyAdminKey = async (config: S3Config, input: string): Promise<boolean> => {
  const value = input.trim()
  if (!value) {
    return false
  }
  const local = useSettings.getState().syncAdminKey
  if (local) {
    return local === value
  }
  const raw = (await readJson(config, adminPath(config))) as { cipher?: unknown } | null
  if (!raw || typeof raw.cipher !== 'string') {
    return false
  }
  const plain = await decryptValue(config, raw.cipher)
  return plain !== null && plain === value
}

/** 踢出一台设备：校验管理密钥后写它的协议文件，它下次同步就会自毁 */
export const kickDevice = async (
  config: S3Config,
  targetId: string,
  issuerId: string,
  adminKey: string
): Promise<boolean> => {
  if (!(await verifyAdminKey(config, adminKey))) {
    return false
  }
  const current = await readProtocol(config, targetId)
  await writeJson(config, protocolPath(config, targetId), {
    version: 1,
    deviceId: targetId,
    name: current?.name ?? '',
    kicked: true,
    kickedAt: Date.now(),
    issuer: issuerId,
    updatedAt: Date.now(),
  } satisfies ProtocolRecord)
  return true
}

/** 被踢出后清空本机的密钥、会话与图片，然后重新加载页面停在这里 */
export const wipeLocal = async (): Promise<void> => {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('chat-demo:')) {
        localStorage.removeItem(key)
      }
    }
  } catch {
    // 存储不可用时只剩内存状态
  }
  try {
    const databases = await indexedDB.databases?.()
    for (const database of databases ?? []) {
      if (database.name) {
        indexedDB.deleteDatabase(database.name)
      }
    }
  } catch {
    // 不支持枚举时按已知库名兜底
    indexedDB.deleteDatabase('chat-demo')
  }
  location.reload()
}
