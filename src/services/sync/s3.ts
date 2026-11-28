/**
 * S3 兼容存储的最小客户端：浏览器内用 SigV4 签名，直接读写对象。
 * 只用到 PUT / GET / HEAD / ListObjectsV2，因此桶必须允许页面来源的 CORS，
 * 且密钥会保存在本机浏览器里（建议用只授权该前缀的专用密钥）。
 */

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

const describe = async (method: string, response: Response): Promise<string> => {
  const text = await response.text().catch(() => '')
  return `${method} ${response.status}${text ? ` ${text.slice(0, 180)}` : ''}`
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
  do {
    const response = await send(config, 'GET', '', {
      query: {
        'list-type': '2',
        prefix,
        ...(token ? { 'continuation-token': token } : {}),
      },
    })
    if (!response.ok) {
      throw new Error(await describe('LIST', response))
    }
    const xml = xmlRoot(new DOMParser().parseFromString(await response.text(), 'application/xml'))
    for (const entry of Array.from(xml.querySelectorAll('Contents'))) {
      const key = entry.querySelector('Key')?.textContent
      if (!key) {
        continue
      }
      const modified = entry.querySelector('LastModified')?.textContent ?? ''
      objects.push({ key, lastModified: Date.parse(modified) || 0 })
    }
    token =
      xml.querySelector('IsTruncated')?.textContent === 'true'
        ? (xml.querySelector('NextContinuationToken')?.textContent ?? null)
        : null
  } while (token)
  return objects
}
