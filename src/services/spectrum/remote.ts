import { request } from '../api/client.js'
import type { ModelConfig, ProviderConfig } from './types.js'
import { anthropicHeader, bearerHeader } from './auth.js'

/** 远端模型：列表接口能给出的只有 id 与可选显示名 */
export type RemoteModel = { id: string; name?: string }

const trimBase = (value: string): string => value.replace(/\/+$/, '')

/** 给请求套一层超时，父级中止时一起中止 */
const withTimeout = (parent: AbortSignal | undefined, seconds: number) => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.max(5, seconds) * 1000)
  const onAbort = () => controller.abort()
  parent?.addEventListener('abort', onAbort)
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer)
      parent?.removeEventListener('abort', onAbort)
    },
  }
}

const readJson = async (response: Response): Promise<Record<string, unknown>> => {
  const body: unknown = await response.json()
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
}

const records = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> => typeof item === 'object' && item !== null
      )
    : []

/** 该提供商没有公开的模型列表接口，只能自定义模型 */
export class ModelsUnsupportedError extends Error {}

/** 明确不提供 /models 的厂商：直接提示，不发无效请求 */
const NO_MODEL_LIST = new Set(['zhipu', 'dashscope', 'ark'])

const vendorOf = (provider: ProviderConfig): string =>
  (provider.presetId ?? provider.id).toLowerCase()

/** DeepSeek 的 anthropic 兼容地址没有 /models，模型列表在 https://api.deepseek.com/models */
const listUrl = (provider: ProviderConfig): string => {
  const base = trimBase(provider.baseUrl)
  const vendor = vendorOf(provider)
  if (vendor.startsWith('deepseek') && /\/anthropic/i.test(base)) {
    const origin = new URL(base).origin
    return `${origin}/models`
  }
  return `${base}/models`
}

/** 拉取提供商支持的模型列表；四种协议各自解析 */
export const fetchProviderModels = async (
  provider: ProviderConfig,
  apiKey: string,
  signal?: AbortSignal
): Promise<RemoteModel[]> => {
  if (NO_MODEL_LIST.has(vendorOf(provider))) {
    throw new ModelsUnsupportedError(vendorOf(provider))
  }
  const timeout = withTimeout(signal, provider.timeoutSeconds)
  const base = trimBase(provider.baseUrl)
  try {
    if (provider.protocol === 'gemini') {
      const key = apiKey.trim()
      const response = await request(
        `${base}/models${key ? `?key=${encodeURIComponent(key)}` : ''}`,
        {
          method: 'GET',
          signal: timeout.signal,
        }
      )
      return records((await readJson(response)).models).flatMap((item) => {
        const name = typeof item.name === 'string' ? item.name.replace(/^models\//, '') : ''
        if (!name) {
          return []
        }
        const methods = Array.isArray(item.supportedGenerationMethods)
          ? item.supportedGenerationMethods
          : []
        if (!methods.includes('generateContent')) {
          return []
        }
        const label = typeof item.displayName === 'string' ? item.displayName : undefined
        return [{ id: name, ...(label ? { name: label } : {}) }]
      })
    }
    const headers: Record<string, string> =
      provider.protocol === 'anthropic' ? anthropicHeader(apiKey) : bearerHeader(apiKey)
    const response = await request(listUrl(provider), {
      method: 'GET',
      headers,
      signal: timeout.signal,
    })
    return records((await readJson(response)).data).flatMap((item) => {
      const id = typeof item.id === 'string' ? item.id : ''
      if (!id) {
        return []
      }
      const label = typeof item.name === 'string' && item.name !== id ? item.name : undefined
      return [{ id, ...(label ? { name: label } : {}) }]
    })
  } catch (error) {
    // 404/405 基本是这家没有列表接口，而不是 Key 错
    const status = (error as { status?: number }).status
    if (status === 404 || status === 405) {
      throw new ModelsUnsupportedError(vendorOf(provider))
    }
    throw error
  } finally {
    timeout.done()
  }
}

const jsonBody = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

/** 发一条最小请求验证模型可用，返回耗时（毫秒） */
export const testModel = async (
  model: ModelConfig,
  provider: ProviderConfig,
  apiKey: string,
  signal?: AbortSignal
): Promise<number> => {
  const timeout = withTimeout(signal, provider.timeoutSeconds)
  const base = trimBase(provider.baseUrl)
  const started = performance.now()
  try {
    if (provider.protocol === 'anthropic') {
      const response = await request(`${base}/messages`, {
        ...jsonBody({
          model: model.modelId,
          max_tokens: 1,
          messages: [{ role: 'user', content: 'ping' }],
        }),
        headers: {
          'Content-Type': 'application/json',
          ...anthropicHeader(apiKey),
        },
        signal: timeout.signal,
      })
      await response.text()
    } else if (provider.protocol === 'openai-responses') {
      const response = await request(`${base}/responses`, {
        ...jsonBody({ model: model.modelId, input: 'ping', max_output_tokens: 16 }),
        headers: { 'Content-Type': 'application/json', ...bearerHeader(apiKey) },
        signal: timeout.signal,
      })
      await response.text()
    } else if (provider.protocol === 'gemini') {
      const key = apiKey.trim()
      const response = await request(
        `${base}/models/${encodeURIComponent(model.modelId)}:generateContent${key ? `?key=${encodeURIComponent(key)}` : ''}`,
        {
          ...jsonBody({
            contents: [{ parts: [{ text: 'ping' }] }],
            generationConfig: { maxOutputTokens: 1 },
          }),
          signal: timeout.signal,
        }
      )
      await response.text()
    } else {
      const response = await request(`${base}/chat/completions`, {
        ...jsonBody({
          model: model.modelId,
          max_tokens: 1,
          messages: [{ role: 'user', content: 'ping' }],
          stream: false,
        }),
        headers: { 'Content-Type': 'application/json', ...bearerHeader(apiKey) },
        signal: timeout.signal,
      })
      await response.text()
    }
    return Math.round(performance.now() - started)
  } finally {
    timeout.done()
  }
}
