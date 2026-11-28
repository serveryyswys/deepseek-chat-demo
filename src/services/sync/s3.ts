/**
 * S3 兼容存储的最小客户端：浏览器内用 SigV4 签名，直接读写对象。
 * 用到 PUT / GET / HEAD / ListObjectsV2，大文件分片额外用 POST 与 DELETE，
 * 因此桶必须允许页面来源的 CORS，且密钥会保存在本机浏览器里
 * （建议用只授权该前缀的专用密钥）。
 */

import { runPool } from '../../utils/pool.js'

export type S3Config = {
  endpoint: string
  region: string
  bucket: string
  accessKey: string
  secretKey: string
  /** 已归一化为「无前导斜杠、以 / 结尾或为空」 */
  prefix: string
  /** 自建服务（MinIO 等）需要路径风格：host/bucket/key */
  pathStyle: boolean
}

const encoder = new TextEncoder()
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

const hex = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('')

/** WebCrypto 只接受 ArrayBuffer 作为 BufferSource，这里统一拷贝一份 */
const toArrayBuffer = (data: Uint8Array): ArrayBuffer =>
  data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer

const sha256 = async (data: ArrayBuffer): Promise<string> =>
  hex(await crypto.subtle.digest('SHA-256', data))

const sha256Text = (text: string): Promise<string> => sha256(toArrayBuffer(encoder.encode(text)))

const hmac = async (key: ArrayBuffer, data: string): Promise<ArrayBuffer> =>
  crypto.subtle.sign(
    'HMAC',
    await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
    encoder.encode(data)
  )

/** SigV4 要求按 RFC 3986 编码，`!'()*` 也要转义 */
const encode = (value: string): string =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  )

const encodeKey = (key: string): string => key.split('/').map(encode).join('/')

type Target = { url: string; canonicalUri: string; host: string; query: string }

/** 对象地址：路径风格 host/bucket/key，虚拟主机风格 bucket.host/key */
const target = (config: S3Config, key: string, query?: Record<string, string>): Target => {
  const endpoint = new URL(config.endpoint)
  const basePath = endpoint.pathname.replace(/\/+$/, '')
  const keyPath = key ? `/${encodeKey(key)}` : ''
  const canonicalUri = config.pathStyle
    ? `${basePath}/${encode(config.bucket)}${keyPath}`
    : `${basePath}${keyPath}`
  const host = config.pathStyle ? endpoint.host : `${config.bucket}.${endpoint.host}`
  const queryString = query
    ? Object.entries(query)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([name, value]) => `${encode(name)}=${encode(value)}`)
        .join('&')
    : ''
  return {
    url: `${endpoint.protocol}//${host}${canonicalUri}${queryString ? `?${queryString}` : ''}`,
    canonicalUri: canonicalUri || '/',
    host,
    query: queryString,
  }
}

type Body = Uint8Array | Blob | null

const payloadHash = async (body: Body): Promise<string> => {
  if (!body) {
    return EMPTY_SHA256
  }
  return body instanceof Blob ? sha256(await body.arrayBuffer()) : sha256(toArrayBuffer(body))
}

/** 请求头里的签名信息；只签 host 与两个 x-amz-* 头 */
const signedHeaders = async (
  config: S3Config,
  method: string,
  request: Target,
  body: Body
): Promise<Record<string, string>> => {
  const amzDate = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')
  const dateStamp = amzDate.slice(0, 8)
  const hash = await payloadHash(body)
  const canonicalHeaders = `host:${request.host}\nx-amz-content-sha256:${hash}\nx-amz-date:${amzDate}\n`
  const signed = 'host;x-amz-content-sha256;x-amz-date'
  const canonicalRequest = [
    method,
    request.canonicalUri,
    request.query,
    canonicalHeaders,
    signed,
    hash,
  ].join('\n')
  const scope = `${dateStamp}/${config.region}/s3/aws4_request`
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    await sha256Text(canonicalRequest),
  ].join('\n')
  const kDate = await hmac(toArrayBuffer(encoder.encode(`AWS4${config.secretKey}`)), dateStamp)
  const kRegion = await hmac(kDate, config.region)
  const kService = await hmac(kRegion, 's3')
  const kSigning = await hmac(kService, 'aws4_request')
  const signature = hex(await hmac(kSigning, stringToSign))
  return {
    'x-amz-date': amzDate,
    'x-amz-content-sha256': hash,
    Authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKey}/${scope}, SignedHeaders=${signed}, Signature=${signature}`,
  }
}

/**
 * S3 错误码：AWS、MinIO、Ceph、R2 等实现共用这套码，按码给出可操作的中文说明，
 * 不依赖各家的 Message 文案（经常为空或只有一句内部描述）。
 */
const ERROR_HINTS: Record<string, string> = {
  AccessDenied: '拒绝访问：密钥没有该桶的这项权限（LIST / PUT / GET）',
  NoSuchBucket: '存储桶不存在：检查桶名、区域与路径前缀',
  NoSuchKey: '对象不存在',
  NoSuchUpload: '上传已失效，请重试',
  InvalidAccessKeyId: 'Access Key 无效：检查密钥是否填错或已停用',
  SignatureDoesNotMatch: '签名不匹配：检查 Secret Key，或区域与桶不一致',
  RequestTimeTooSkewed: '本机时间与服务端偏差过大，校准时间后重试',
  InvalidBucketName: '桶名不合法',
  AuthorizationHeaderMalformed: '请求的区域与桶所属区域不一致',
  SlowDown: '请求过于频繁，稍后重试',
  ServiceUnavailable: '存储服务暂不可用，稍后重试',
}

/** 从 XML 错误体里取错误码与原始消息 */
const errorBody = (text: string): { code: string; message: string } => {
  const code = /<Code>([^<]*)<\/Code>/.exec(text)?.[1]?.trim() ?? ''
  const message = /<Message>([^<]*)<\/Message>/.exec(text)?.[1]?.trim() ?? ''
  return { code, message }
}

const describe = async (method: string, response: Response): Promise<string> => {
  const text = await response.text().catch(() => '')
  const { code, message } = errorBody(text)
  const hint = ERROR_HINTS[code]
  if (hint) {
    return `${method} ${response.status} ${hint}${code ? `（${code}）` : ''}`
  }
  const detail = code ? `${code}${message ? ` ${message}` : ''}` : text.slice(0, 180)
  return `${method} ${response.status}${detail ? ` ${detail}` : ''}`
}

const send = async (
  config: S3Config,
  method: string,
  key: string,
  options: { query?: Record<string, string>; body?: Body; contentType?: string } = {}
): Promise<Response> => {
  const request = target(config, key, options.query)
  const body = options.body ?? null
  try {
    return await fetch(request.url, {
      method,
      headers: {
        ...(await signedHeaders(config, method, request, body)),
        ...(options.contentType ? { 'Content-Type': options.contentType } : {}),
      },
      body: body as BodyInit | null,
      // 存储对象只认服务端最新内容：避免浏览器拿缓存回 304，读到过期或空的旧副本
      cache: 'no-store',
    })
  } catch (error) {
    // fetch 在网络失败或跨域被拦时只抛出 TypeError，给出可操作的提示
    throw new Error(
      `无法连接存储服务（检查地址、HTTPS 与桶的 CORS 配置）：${
        error instanceof Error ? error.message : String(error)
      }`
    )
  }
}

export const putObject = async (
  config: S3Config,
  key: string,
  body: Uint8Array | Blob,
  contentType: string
): Promise<void> => {
  const response = await send(config, 'PUT', key, { body, contentType })
  if (!response.ok) {
    throw new Error(await describe('PUT', response))
  }
}

/** 超过这个大小才分块；小对象直接一次 PUT，少两次往返 */
const CHUNK_THRESHOLD = 8 * 1024 * 1024
/** S3 分片下限 5 MiB（最后一片除外） */
const MIN_PART_SIZE = 5 * 1024 * 1024
const MAX_PART_SIZE = 64 * 1024 * 1024
const MAX_PARTS = 1000

const xmlText = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const multipartXml = async (method: string, response: Response): Promise<Document> => {
  if (!response.ok) {
    throw new Error(await describe(method, response))
  }
  return xmlRoot(new DOMParser().parseFromString(await response.text(), 'application/xml'))
}

/** 开始分片上传，返回服务端的 UploadId */
const createMultipartUpload = async (
  config: S3Config,
  key: string,
  contentType: string
): Promise<string> => {
  const response = await send(config, 'POST', key, { query: { uploads: '' }, contentType })
  const xml = await multipartXml('POST', response)
  const uploadId = xml.querySelector('UploadId')?.textContent
  if (!uploadId) {
    throw new Error('分片上传未返回 UploadId')
  }
  return uploadId
}

const uploadPart = async (
  config: S3Config,
  key: string,
  uploadId: string,
  number: number,
  body: Blob
): Promise<string> => {
  const response = await send(config, 'PUT', key, {
    query: { partNumber: String(number), uploadId },
    body,
  })
  if (!response.ok) {
    throw new Error(await describe('PUT', response))
  }
  const etag = response.headers.get('ETag')
  if (!etag) {
    throw new Error('分片上传未返回 ETag（检查桶的 CORS 是否暴露 ETag）')
  }
  return etag
}

const completeMultipartUpload = async (
  config: S3Config,
  key: string,
  uploadId: string,
  parts: { number: number; etag: string }[]
): Promise<void> => {
  const body = encoder.encode(
    `<CompleteMultipartUpload>${parts
      .sort((a, b) => a.number - b.number)
      .map(
        (part) =>
          `<Part><PartNumber>${part.number}</PartNumber><ETag>${xmlText(part.etag)}</ETag></Part>`
      )
      .join('')}</CompleteMultipartUpload>`
  )
  const response = await send(config, 'POST', key, {
    query: { uploadId },
    body,
    contentType: 'application/xml',
  })
  if (!response.ok) {
    throw new Error(await describe('POST', response))
  }
}

const abortMultipartUpload = async (
  config: S3Config,
  key: string,
  uploadId: string
): Promise<void> => {
  await send(config, 'DELETE', key, { query: { uploadId } })
}

/** 分片大小随文件增长，控制在 5–64 MiB 且不超过 S3 的分片数上限 */
export const partSizeFor = (size: number): number =>
  Math.max(
    MIN_PART_SIZE,
    Math.min(MAX_PART_SIZE, Math.max(Math.ceil(size / 8), Math.ceil(size / MAX_PARTS)))
  )

/**
 * 上传附件：小文件一次 PUT；大文件按动态分片并行上传，任一步失败就中止分片并回退单次 PUT，
 * 兼容不支持分片或将 ETag 挡在 CORS 之外的服务。
 */
export const putObjectChunked = async (
  config: S3Config,
  key: string,
  blob: Blob,
  contentType: string,
  concurrency: number
): Promise<void> => {
  if (blob.size < CHUNK_THRESHOLD) {
    await putObject(config, key, blob, contentType)
    return
  }
  const partSize = partSizeFor(blob.size)
  const count = Math.ceil(blob.size / partSize)
  // 文件级已经在并发；分片再开满会叠乘，限制单文件的分片并行数
  const lanes = Math.min(Math.max(1, concurrency), 8)
  let uploadId: string | null = null
  try {
    uploadId = await createMultipartUpload(config, key, contentType)
    const parts: { number: number; etag: string }[] = []
    await runPool(
      Array.from({ length: count }, (_, index) => index + 1),
      lanes,
      async (number) => {
        const start = (number - 1) * partSize
        const chunk = blob.slice(start, Math.min(start + partSize, blob.size))
        parts.push({
          number,
          etag: await uploadPart(config, key, uploadId as string, number, chunk),
        })
      }
    )
    await completeMultipartUpload(config, key, uploadId, parts)
  } catch (error) {
    if (uploadId) {
      await abortMultipartUpload(config, key, uploadId).catch(() => {
        // 中止失败也不影响回退后的结果，未完成的分片不会成为对象
      })
    }
    try {
      await putObject(config, key, blob, contentType)
    } catch {
      throw error
    }
  }
}

export const headObject = async (config: S3Config, key: string): Promise<boolean> => {
  const response = await send(config, 'HEAD', key)
  if (response.status === 404) {
    return false
  }
  if (!response.ok) {
    throw new Error(await describe('HEAD', response))
  }
  return true
}

export const getObject = async (config: S3Config, key: string): Promise<Blob | null> => {
  const response = await send(config, 'GET', key)
  if (response.status === 404) {
    return null
  }
  if (!response.ok) {
    throw new Error(await describe('GET', response))
  }
  return response.blob()
}

const xmlRoot = (xml: Document) => {
  if (xml.querySelector('parsererror')) {
    throw new Error('LIST 返回的内容不是有效的 XML')
  }
  return xml
}

export type S3Object = { key: string; lastModified: number }

/** ListObjectsV2：返回前缀下的对象键与修改时间，自动翻页 */
export const listObjects = async (config: S3Config, prefix: string): Promise<S3Object[]> => {
  const objects: S3Object[] = []
  let token: string | null = null
  /** 服务端截断了却没给令牌时，用 start-after 从上一页末尾继续 */
  let startAfter: string | null = null
  let more = true
  while (more) {
    const response = await send(config, 'GET', '', {
      query: {
        'list-type': '2',
        prefix,
        ...(token ? { 'continuation-token': token } : {}),
        ...(startAfter ? { 'start-after': startAfter } : {}),
      },
    })
    if (!response.ok) {
      throw new Error(await describe('LIST', response))
    }
    const xml = xmlRoot(new DOMParser().parseFromString(await response.text(), 'application/xml'))
    const keys: string[] = []
    for (const entry of Array.from(xml.querySelectorAll('Contents'))) {
      const key = entry.querySelector('Key')?.textContent
      if (!key) {
        continue
      }
      keys.push(key)
      const modified = entry.querySelector('LastModified')?.textContent ?? ''
      objects.push({ key, lastModified: Date.parse(modified) || 0 })
    }
    const truncated = xml.querySelector('IsTruncated')?.textContent?.trim() === 'true'
    const next =
      xml.querySelector('NextContinuationToken')?.textContent?.trim() ||
      xml.querySelector('NextMarker')?.textContent?.trim() ||
      null
    if (!truncated) {
      more = false
      break
    }
    if (next) {
      token = next
      startAfter = null
      continue
    }
    // 有些兼容实现只标 IsTruncated 不给令牌：按最后一页的最后一个键继续，翻不动就停
    const last = keys[keys.length - 1]
    if (!last || last === startAfter) {
      more = false
      break
    }
    startAfter = last
    token = null
  }
  return objects
}
