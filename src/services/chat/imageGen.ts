import type { ClientToolDefinition } from '../api/types.js'
import { useSettings } from '../settings.js'
import { loadFile, saveFiles } from './db.js'
import type { FileAttachment } from './types.js'

/**
 * 图片生成：走 OpenAI 兼容接口，生成结果下载到本机附件库，
 * 工具只把 Markdown 图片行交给模型，模型原样输出即可在正文里展示。
 */

/** 单次最多参考图张数 */
const MAX_REFERENCE_IMAGES = 4
/** 单张参考图上限 */
const MAX_REFERENCE_BYTES = 20 * 1024 * 1024
/** 单次最多生成张数 */
const MAX_COUNT = 4

/** 正文里引用本机附件的 Markdown 图片地址前缀 */
export const ATTACHMENT_SCHEME = 'attachment:'

export const IMAGE_TOOL: ClientToolDefinition = {
  name: 'generate_image',
  description: [
    '用配置好的图片模型根据文字描述生成图片。生成结果保存在本机并随会话同步，',
    '工具返回若干行 Markdown 图片；把每一行原样放进回答即可展示，不要改写路径。',
    '需要参考图时（例如改图、图生图），在 images 里填写对话中图片附件的文件名。',
  ].join(''),
  input_schema: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: '图片描述，越具体越好' },
      size: {
        type: 'string',
        description:
          '图片尺寸，宽x高，例如 1024x1024、1536x1024、1024x1792。按画面需要自行决定；留空则用设置里的默认尺寸。',
      },
      count: { type: 'integer', description: `生成张数，1-${MAX_COUNT}，默认使用设置里的张数` },
      images: {
        type: 'array',
        items: { type: 'string' },
        description: '参考图的文件名；仅在设置允许图片模型接受附件时可用',
      },
    },
    required: ['prompt'],
  },
}

type Settings = ReturnType<typeof useSettings.getState>

/** 配置齐全才提供工具 */
export const imageGenReady = (settings: Settings): boolean =>
  Boolean(
    settings.imageGenEnabled &&
    settings.imageGenBaseUrl.trim() &&
    settings.imageGenApiKey.trim() &&
    settings.imageGenModel.trim()
  )

const clampCount = (value: unknown, fallback: number) => {
  const parsed = Math.floor(Number(value))
  const count = Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
  return Math.min(MAX_COUNT, Math.max(1, count))
}

/** 尺寸由模型决定：接受「宽x高」或 auto，其他值退回默认尺寸 */
const normalizeSize = (value: unknown): string | null => {
  const size = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s*[×*]\s*/g, 'x')
  if (size === 'auto') {
    return 'auto'
  }
  return /^\d{1,5}x\d{1,5}$/.test(size) ? size : null
}

const pickSize = (value: unknown, fallback: string) =>
  normalizeSize(value) ?? normalizeSize(fallback) ?? '1024x1024'

/** 参考图转 data URL：不支持编辑接口的服务约定把参考图放在生成请求的 image 字段里 */
const blobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

const mimeExt = (mime: string) => {
  if (mime === 'image/webp') {
    return 'webp'
  }
  if (mime === 'image/jpeg') {
    return 'jpg'
  }
  if (mime === 'image/gif') {
    return 'gif'
  }
  return 'png'
}

/** base64 转 Blob，避免 data: 形式在下载时被浏览器拦截 */
const decodeBase64 = (value: string, mime: string): Blob => {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return new Blob([bytes], { type: mime || 'image/png' })
}

/** 远程图片地址转 Blob；服务商未开放 CORS 时会失败，由调用方给出提示 */
const downloadImage = async (url: string, signal?: AbortSignal): Promise<Blob> => {
  const response = await fetch(url, { signal, cache: 'no-store' })
  if (!response.ok) {
    throw new Error(`下载生成的图片失败（HTTP ${response.status}）`)
  }
  const blob = await response.blob()
  if (!blob.type.startsWith('image/')) {
    throw new Error('图片地址返回的不是图片')
  }
  return blob
}

const findImageFile = (files: FileAttachment[], name: string) => {
  const target = name.trim().toLowerCase()
  if (!target) {
    return undefined
  }
  return files.find(
    (file) =>
      file.isImage &&
      (file.name.toLowerCase() === target || file.name.toLowerCase().includes(target))
  )
}

type GeneratedImage = { blob: Blob; mimeType: string }

/** 解析 OpenAI 兼容响应里的 data 数组 */
const readImages = async (body: unknown, signal?: AbortSignal): Promise<GeneratedImage[]> => {
  const data = (body as { data?: unknown })?.data
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('图片服务没有返回图片')
  }
  const images: GeneratedImage[] = []
  for (const item of data) {
    const entry = item as { b64_json?: unknown; url?: unknown; revised_prompt?: unknown }
    if (typeof entry.b64_json === 'string' && entry.b64_json) {
      images.push({ blob: decodeBase64(entry.b64_json, 'image/png'), mimeType: 'image/png' })
      continue
    }
    if (typeof entry.url === 'string' && entry.url) {
      const blob = await downloadImage(entry.url, signal)
      images.push({ blob, mimeType: blob.type || 'image/png' })
    }
  }
  if (images.length === 0) {
    throw new Error('图片服务没有返回可用的图片内容')
  }
  return images
}

const requestImages = async (
  settings: Settings,
  prompt: string,
  size: string,
  count: number,
  refs: Blob[],
  signal?: AbortSignal
): Promise<GeneratedImage[]> => {
  const base = settings.imageGenBaseUrl.trim().replace(/\/+$/, '')
  const headers: Record<string, string> = {
    Authorization: `Bearer ${settings.imageGenApiKey.trim()}`,
  }
  let response: Response
  if (refs.length > 0 && settings.imageGenSupportsEdit) {
    const form = new FormData()
    form.append('model', settings.imageGenModel.trim())
    form.append('prompt', prompt)
    form.append('n', String(count))
    form.append('size', size)
    refs.forEach((blob, index) => {
      const ext = mimeExt(blob.type)
      form.append('image', blob, `reference-${index + 1}.${ext}`)
    })
    response = await fetch(`${base}/images/edits`, {
      method: 'POST',
      headers,
      body: form,
      signal,
    })
  } else {
    headers['Content-Type'] = 'application/json'
    const images = refs.length > 0 ? await Promise.all(refs.map(blobToDataUrl)) : []
    response = await fetch(`${base}/images/generations`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: settings.imageGenModel.trim(),
        prompt,
        n: count,
        size,
        response_format: 'b64_json',
        ...(images.length > 0 ? { image: images } : {}),
      }),
      signal,
    })
  }
  if (!response.ok) {
    let detail = ''
    try {
      const text = await response.text()
      detail = text.slice(0, 300)
    } catch {
      // 读不到响应体时只报状态码
    }
    throw new Error(`图片服务返回 HTTP ${response.status}${detail ? `：${detail}` : ''}`)
  }
  return readImages(await response.json(), signal)
}

export type ImageToolResult = {
  /** 回传给模型的工具结果 */
  content: string
  /** 生成并落库的附件，调用方挂到当前回答上，随会话同步 */
  files: FileAttachment[]
}

/**
 * 执行一次图片生成。任何失败都转成可读文本交给模型，不抛异常打断本轮回答。
 */
export const runImageTool = async (
  input: unknown,
  files: FileAttachment[],
  signal?: AbortSignal
): Promise<ImageToolResult> => {
  const settings = useSettings.getState()
  if (!imageGenReady(settings)) {
    return {
      content: '图片生成不可用：请先在设置的「图片生成配置」里填写服务地址、密钥与模型。',
      files: [],
    }
  }
  const args = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const prompt = String(args.prompt ?? '').trim()
  if (!prompt) {
    return { content: '图片生成失败：缺少图片描述 prompt。', files: [] }
  }
  const size = pickSize(args.size, settings.imageGenSize)
  const count = clampCount(args.count, settings.imageGenCount)
  const names = Array.isArray(args.images)
    ? args.images.map((item) => String(item))
    : String(args.images ?? '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
  const refs: Blob[] = []
  if (settings.imageGenAcceptsFiles && names.length > 0) {
    for (const name of names.slice(0, MAX_REFERENCE_IMAGES)) {
      const file = findImageFile(files, name)
      if (!file) {
        return {
          content: `图片生成失败：没有找到参考图「${name}」。可用图片：${
            files
              .filter((item) => item.isImage)
              .map((item) => item.name)
              .join('、') || '无'
          }`,
          files: [],
        }
      }
      const blob = await loadFile(file.id)
      if (!blob) {
        return { content: `图片生成失败：参考图「${file.name}」的原件已不在本机。`, files: [] }
      }
      if (blob.size > MAX_REFERENCE_BYTES) {
        return { content: `图片生成失败：参考图「${file.name}」超过 20 MB。`, files: [] }
      }
      refs.push(blob)
    }
  }
  try {
    const images = await requestImages(settings, prompt, size, count, refs, signal)
    const stamp = Date.now()
    const saved: FileAttachment[] = []
    const blobs: { id: string; blob: Blob }[] = []
    images.forEach((image, index) => {
      const mimeType = image.mimeType || 'image/png'
      const id = crypto.randomUUID()
      const name = `generated-${stamp}-${index + 1}.${mimeExt(mimeType)}`
      blobs.push({ id, blob: image.blob.slice(0, image.blob.size, mimeType) })
      saved.push({
        id,
        serverId: null,
        name,
        size: image.blob.size,
        isImage: true,
        mimeType,
      })
    })
    await saveFiles(blobs)
    const lines = saved.map(
      (file, index) => `![生成图片 ${index + 1}](${ATTACHMENT_SCHEME}${file.id})`
    )
    return {
      content: [
        `已生成 ${saved.length} 张图片，保存在本机并会随会话同步。`,
        '把下面每一行 Markdown 原样放进回答，不要改写路径或省略任何一张：',
        ...lines,
      ].join('\n'),
      files: saved,
    }
  } catch (error) {
    if (signal?.aborted) {
      return { content: '图片生成已取消。', files: [] }
    }
    return {
      content: `图片生成失败：${error instanceof Error ? error.message : String(error)}`,
      files: [],
    }
  }
}
