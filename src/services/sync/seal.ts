import { decryptValue, encryptValue } from './crypto.js'
import type { S3Config } from './s3.js'

/**
 * 会话内容的信封：新版本把整段 JSON 加密后放进 cipher，云端只有密文。
 * 读的时候同时认两种形状——有 cipher 就解密，没有就是旧版明文，
 * 旧数据照常读入，等本机再上传时自然换成加密格式。
 */
export const sealJson = async (config: S3Config, value: unknown): Promise<unknown> => ({
  version: 2,
  sealed: true,
  cipher: await encryptValue(config, JSON.stringify(value)),
})

/** 解开云端对象；解不开（换了存储凭据）或格式不认识时返回 null */
export const openJson = async (config: S3Config, raw: unknown): Promise<unknown> => {
  if (raw && typeof raw === 'object' && (raw as { sealed?: unknown }).sealed === true) {
    const cipher = (raw as { cipher?: unknown }).cipher
    if (typeof cipher !== 'string') {
      return null
    }
    const plain = await decryptValue(config, cipher)
    if (plain === null) {
      return null
    }
    try {
      return JSON.parse(plain)
    } catch {
      return null
    }
  }
  return raw
}

/** 云端对象是否是加密格式 */
export const isSealed = (raw: unknown): boolean =>
  Boolean(raw && typeof raw === 'object' && (raw as { sealed?: unknown }).sealed === true)
