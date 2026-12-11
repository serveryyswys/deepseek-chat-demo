import type { ClientToolDefinition } from '../api/types.js'
import { uploadFile } from '../api/client.js'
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

/** 从零生成：不接收参考图，走 /images/generations */
export const IMAGE_TOOL: ClientToolDefinition = {
  name: 'generate_image',
  description: [
    '用文字描述从零生成图片（生成，不基于任何现有图片）。',
    '结果保存在本机并随会话同步，工具返回若干行 Markdown 图片；把每一行原样放进回答，不要改写路径。',
    '要基于对话里的图片修改、重绘或做图生图，改用 edit_image。',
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
    },
    required: ['prompt'],
  },
}

/** 查看图片：把本机图片上传到 Files API 后随工具结果放进上下文，模型即可识图 */
export const READ_TOOL: ClientToolDefinition = {
  name: 'read',
  description: [
    '读取对话里某个附件的内容：图片进上下文、音频先转写成文字、文本按需给出正文。',
    'file 填附件文件名，或上一轮 Markdown 图片路径里 attachment: 后面的 id。',
    'file 也可以是一张图片的网址：先判断链接是不是图片，是就下载进图库并放进上下文，不是就按网页正文读取。',
    '图片读入后下一轮就能描述或继续修改。',
  ].join(''),
  input_schema: {
    type: 'object',
    properties: {
      file: { type: 'string', description: '附件文件名、attachment: 后面的附件 id，或图片网址' },
    },
    required: ['file'],
  },
}

/** 编辑已有图片：必须带参考图，走 /images/edits */
export const EDIT_TOOL: ClientToolDefinition = {
  name: 'edit_image',
  description: [
    '基于对话里已有的图片做修改、重绘或风格转换（编辑，不是从零生成）。',
    'images 必填，填写对话中图片附件的文件名；结果同样保存到本机并返回 Markdown 图片行。',
    '用户没有提供可编辑的图片、或只是要一张新图时，用 generate_image。',
  ].join(''),
  input_schema: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: '希望如何修改这张图片，越具体越好' },
      images: {
        type: 'array',
        items: { type: 'string' },
        description:
          '要编辑的图片：对话里图片附件的文件名，或上一轮 Markdown 图片路径里的附件 id，至少一张',
      },
      size: {
        type: 'string',
        description:
          '输出尺寸，宽x高，例如 1024x1024。按需要自行决定；留空则沿用参考图尺寸或默认尺寸。',
      },
      count: { type: 'integer', description: '生成张数，1-4，默认使用设置里的张数' },
    },
    required: ['prompt', 'images'],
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

/** 参考图既能按文件名找，也能按上一轮 Markdown 里的附件 id（含 attachment: 前缀）找 */
const findImageFile = (files: FileAttachment[], value: string) => {
  const raw = value.trim()
  const bare = raw.startsWith(ATTACHMENT_SCHEME) ? raw.slice(ATTACHMENT_SCHEME.length) : raw
  const target = raw.toLowerCase()
  if (!target) {
    return undefined
  }
  return files.find(
    (file) =>
      file.isImage &&
      (file.id === bare ||
        file.name.toLowerCase() === target ||
        file.name.toLowerCase().includes(target))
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
  mode: 'generate' | 'edit',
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
  if (mode === 'edit') {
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
    response = await fetch(`${base}/images/generations`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: settings.imageGenModel.trim(),
        prompt,
        n: count,
        size,
        response_format: 'b64_json',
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

export type ReadImageResult = {
  content: string
  /** 已上传到 Files API 的 file_id，随工具结果作为图片块进入上下文 */
  images: string[]
}

/** 本机附件已经上传过的 file_id，避免反复上传同一张图 */
const uploadedIds = new Map<string, string>()

/** 查看图片：上传后把 file_id 交给调用方放进工具结果 */
export const runReadImageTool = async (
  input: unknown,
  files: FileAttachment[],
  signal?: AbortSignal
): Promise<ReadImageResult> => {
  const settings = useSettings.getState()
  const args = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const value = String(args.image ?? '').trim()
  const file = findImageFile(files, value)
  if (!file) {
    return {
      content: `查看图片失败：没有找到「${value}」。可用图片：${
        files
          .filter((entry) => entry.isImage)
          .map((entry) => entry.name)
          .join('、') || '无'
      }`,
      images: [],
    }
  }
  const cached = uploadedIds.get(file.id)
  if (cached) {
    return { content: `已把图片「${file.name}」放入上下文。`, images: [cached] }
  }
  const apiKey = settings.apiKey ?? ''
  if (!apiKey) {
    return { content: '查看图片失败：缺少对话 API Key。', images: [] }
  }
  const blob = await loadFile(file.id)
  if (!blob) {
    return { content: `查看图片失败：图片「${file.name}」的原件已不在本机。`, images: [] }
  }
  try {
    const uploaded = await uploadFile(
      apiKey,
      new File([blob], file.name, { type: file.mimeType || blob.type || 'image/png' }),
      null,
      signal
    )
    uploadedIds.set(file.id, uploaded.id)
    return { content: `已把图片「${file.name}」放入上下文。`, images: [uploaded.id] }
  } catch (error) {
    return {
      content: `查看图片失败：${error instanceof Error ? error.message : String(error)}`,
      images: [],
    }
  }
}

/** 网络图片：按扩展名兜底判断，避免服务端不给 content-type */
const URL_IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i
/** 单张网络图片上限，超过就不进上下文 */
const MAX_URL_IMAGE_BYTES = 20 * 1024 * 1024

export type UrlImageResult =
  /** 链接不是图片：由调用方按网页正文读取 */
  { kind: 'other' } | { kind: 'image'; content: string; images: string[]; files: FileAttachment[] }

/**
 * read 指向网址时先判断是不是图片：是就下载进本机图库（来源记为网络下载），
 * 再按查看图片的方式上传并放进上下文；不是图片交给网页抓取。
 */
export const runReadUrlImage = async (
  url: string,
  signal?: AbortSignal
): Promise<UrlImageResult> => {
  let blob: Blob
  try {
    const response = await fetch(url, { signal, cache: 'no-store' })
    if (!response.ok) {
      return { kind: 'other' }
    }
    const declared = (response.headers.get('content-type') ?? '').toLowerCase()
    if (!declared.startsWith('image/') && !URL_IMAGE_EXT.test(new URL(url).pathname)) {
      return { kind: 'other' }
    }
    blob = await response.blob()
  } catch (error) {
    if (signal?.aborted) {
      throw error
    }
    // 跨域限制或目标不可达：当作读不到图片，交给网页抓取给出提示
    return { kind: 'other' }
  }
  const mimeType = blob.type.startsWith('image/') ? blob.type : ''
  if (!mimeType) {
    return { kind: 'other' }
  }
  if (blob.size > MAX_URL_IMAGE_BYTES) {
    return {
      kind: 'image',
      content: `读取失败：这张图超过 20 MB，没有放进上下文。`,
      images: [],
      files: [],
    }
  }
  const id = crypto.randomUUID()
  const name = `web-${Date.now()}-1.${mimeExt(mimeType)}`
  const file: FileAttachment = {
    id,
    serverId: null,
    name,
    size: blob.size,
    isImage: true,
    mimeType,
  }
  await saveFiles([{ id, blob: blob.slice(0, blob.size, mimeType) }])
  // 复用查看图片的上传路径：附件先落库，再按文件名找回来
  const read = await runReadImageTool({ image: name }, [file], signal)
  return {
    kind: 'image',
    content: [
      `已把这张网图下载到图库（${name}）。`,
      read.content,
      '需要展示时把下面这一行 Markdown 原样放进回答：',
      `![网络图片](${ATTACHMENT_SCHEME}${id})`,
    ].join('\n'),
    images: read.images,
    files: [file],
  }
}

/**
 * 执行一次图片生成或编辑。任何失败都转成可读文本交给模型，不抛异常打断本轮回答。
 */
export const runImageTool = async (
  name: string,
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
  const mode = name === 'edit_image' ? 'edit' : 'generate'
  if (mode === 'edit' && !settings.imageGenSupportsEdit) {
    return { content: '图片编辑不可用：当前设置未开启「支持编辑接口」。', files: [] }
  }
  const args = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const prompt = String(args.prompt ?? '').trim()
  if (!prompt) {
    return { content: '图片生成失败：缺少描述 prompt。', files: [] }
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
  if (mode === 'edit') {
    if (names.length === 0) {
      return {
        content: '图片编辑失败：edit_image 需要通过 images 指定要编辑的图片文件名。',
        files: [],
      }
    }
    for (const item of names.slice(0, MAX_REFERENCE_IMAGES)) {
      const file = findImageFile(files, item)
      if (!file) {
        return {
          content: `图片编辑失败：没有找到图片「${item}」。可用图片：${
            files
              .filter((entry) => entry.isImage)
              .map((entry) => entry.name)
              .join('、') || '无'
          }`,
          files: [],
        }
      }
      const blob = await loadFile(file.id)
      if (!blob) {
        return { content: `图片编辑失败：图片「${file.name}」的原件已不在本机。`, files: [] }
      }
      if (blob.size > MAX_REFERENCE_BYTES) {
        return { content: `图片编辑失败：图片「${file.name}」超过 20 MB。`, files: [] }
      }
      refs.push(blob)
    }
  }
  try {
    const images = await requestImages(settings, mode, prompt, size, count, refs, signal)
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
    const label = mode === 'edit' ? '编辑图片' : '生成图片'
    const lines = saved.map(
      (file, index) => `![${label} ${index + 1}](${ATTACHMENT_SCHEME}${file.id})`
    )
    return {
      content: [
        `已${mode === 'edit' ? '编辑' : '生成'} ${saved.length} 张图片，保存在本机并会随会话同步。`,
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
