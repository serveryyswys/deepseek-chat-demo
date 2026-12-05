import { request } from '../api/client.js'
import type { ModelConfig, ProviderConfig } from './types.js'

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

/** 拉取提供商支持的模型列表；四种协议各自解析 */
export const fetchProviderModels = async (
  provider: ProviderConfig,
  apiKey: string,
  signal?: AbortSignal
): Promise<RemoteModel[]> => {
  const timeout = withTimeout(signal, provider.timeoutSeconds)
  const base = trimBase(provider.baseUrl)
  try {
    if (provider.protocol === 'gemini') {
      const response = await request(`${base}/models?key=${encodeURIComponent(apiKey)}`, {
        method: 'GET',
        signal: timeout.signal,
      })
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
      provider.protocol === 'anthropic'
        ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
        : { Authorization: `Bearer ${apiKey}` }
    const response = await request(`${base}/models`, {
      method: 'GET',
      headers,
      signal: timeout.signal,
    })
    return records((await readJson(response)).data).flatMap((item) => {
      const id = typeof item.id === 'string' ? item.id : ''
      return id ? [{ id }] : []
    })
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
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        signal: timeout.signal,
      })
      await response.text()
    } else if (provider.protocol === 'openai-responses') {
      const response = await request(`${base}/responses`, {
        ...jsonBody({ model: model.modelId, input: 'ping', max_output_tokens: 16 }),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        signal: timeout.signal,
      })
      await response.text()
    } else if (provider.protocol === 'gemini') {
      const response = await request(
        `${base}/models/${encodeURIComponent(model.modelId)}:generateContent?key=${encodeURIComponent(apiKey)}`,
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
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        signal: timeout.signal,
      })
      await response.text()
    }
    return Math.round(performance.now() - started)
  } finally {
    timeout.done()
  }
}
