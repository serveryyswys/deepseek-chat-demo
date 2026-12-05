import type { S3Config } from './s3.js'

/**
 * 敏感设置项上传前的加密：AES-256-GCM，密钥由本机保存的存储连接凭据派生。
 * 凭据（accessKey / secretKey）本身从不进入云端，所以云端只有密文；
 * 同一套凭据的另一台设备能解开，换了凭据后旧密文解不开，只影响这一项（按原样跳过）。
 */
const PREFIX = 'enc:v1:'
/** PBKDF2 迭代次数：只在本机算一次，之后按凭据缓存 */
const ITERATIONS = 150_000

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** 派生密钥按凭据缓存，避免每轮同步都重算 PBKDF2 */
const derived = new Map<string, Promise<CryptoKey>>()

const idOf = (config: S3Config): string =>
  `${config.accessKey}\u0000${config.secretKey}\u0000${config.bucket}`

const deriveKey = (config: S3Config): Promise<CryptoKey> => {
  const id = idOf(config)
  const cached = derived.get(id)
  if (cached) {
    return cached
  }
  const material = encoder.encode(`${config.accessKey}\n${config.secretKey}`)
  const salt = encoder.encode(`chat-demo:sync:${config.bucket}`)
  const task = crypto.subtle
    .importKey('raw', material, 'PBKDF2', false, ['deriveKey'])
    .then((base) =>
      crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
        base,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      )
    )
  derived.set(id, task)
  return task
}

const toBase64 = (data: Uint8Array): string => {
  let binary = ''
  for (const byte of data) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

const fromBase64 = (value: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(value)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

export const isEncrypted = (value: string): boolean => value.startsWith(PREFIX)

/** 加密一个字符串，输出可直接写进云端设置对象 */
export const encryptValue = async (config: S3Config, plain: string): Promise<string> => {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveKey(config)
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(plain))
  return `${PREFIX}${toBase64(iv)}.${toBase64(new Uint8Array(cipher))}`
}

/** 解密云端值；不是密文时原样返回，解不开时返回 null 由调用方跳过 */
export const decryptValue = async (config: S3Config, value: string): Promise<string | null> => {
  if (!isEncrypted(value)) {
    return value
  }
  const [ivPart, dataPart] = value.slice(PREFIX.length).split('.')
  if (!ivPart || !dataPart) {
    return null
  }
  try {
    const key = await deriveKey(config)
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(ivPart) },
      key,
      fromBase64(dataPart)
    )
    return decoder.decode(plain)
  } catch {
    return null
  }
}
