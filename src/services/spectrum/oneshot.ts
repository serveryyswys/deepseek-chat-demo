import { request } from '../api/client.js'
import type { SpectrumTarget } from '../chat/replyPlan.js'
import { anthropicHeader, bearerHeader } from './auth.js'

const trimBase = (value: string): string => value.replace(/\/+$/, '')

const timeoutSignal = (parent: AbortSignal | undefined, seconds: number) => {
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

const post = async (
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal
) => {
  const response = await request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal,
  })
  return (await response.json()) as Record<string, unknown>
}

const textOf = (parts: unknown, key: 'text'): string => {
  if (!Array.isArray(parts)) {
    return ''
  }
  return parts
    .flatMap((part) => {
      if (typeof part !== 'object' || part === null) {
        return []
      }
      const value = (part as Record<string, unknown>)[key]
      return typeof value === 'string' ? [value] : []
    })
    .join('')
}

/**
 * 单次非流式补全：标题这类短任务用。
 * 只走各协议的纯文本请求，不参与工具与思考流程。
 */
export const completeText = async (
  target: SpectrumTarget,
  prompt: string,
  options: { system?: string; maxTokens?: number; signal?: AbortSignal } = {}
): Promise<string> => {
  const { provider, apiKey, modelId } = target
  const timeout = timeoutSignal(options.signal, provider.timeoutSeconds)
  const base = trimBase(provider.baseUrl)
  const maxTokens = options.maxTokens ?? 64
  try {
    if (provider.protocol === 'anthropic') {
      const body = await post(
        `${base}/messages`,
        anthropicHeader(apiKey),
        {
          model: modelId,
          max_tokens: maxTokens,
          ...(options.system ? { system: options.system } : {}),
          messages: [{ role: 'user', content: prompt }],
        },
        timeout.signal
      )
      if (!Array.isArray(body.content)) {
        return ''
      }
      return body.content
        .flatMap((block) => {
          if (typeof block !== 'object' || block === null) {
            return []
          }
          const entry = block as Record<string, unknown>
          return entry.type === 'text' && typeof entry.text === 'string' ? [entry.text] : []
        })
        .join('')
    }
    if (provider.protocol === 'gemini') {
      const key = apiKey.trim()
      const body = await post(
        `${base}/models/${encodeURIComponent(modelId)}:generateContent${key ? `?key=${encodeURIComponent(key)}` : ''}`,
        {},
        {
          ...(options.system ? { systemInstruction: { parts: [{ text: options.system }] } } : {}),
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: maxTokens },
        },
        timeout.signal
      )
      const candidates = Array.isArray(body.candidates) ? body.candidates : []
      const first = candidates[0]
      if (typeof first !== 'object' || first === null) {
        return ''
      }
      const content = (first as Record<string, unknown>).content
      if (typeof content !== 'object' || content === null) {
        return ''
      }
      return textOf((content as Record<string, unknown>).parts, 'text')
    }
    if (provider.protocol === 'openai-responses') {
      const body = await post(
        `${base}/responses`,
        bearerHeader(apiKey),
        {
          model: modelId,
          input: prompt,
          max_output_tokens: maxTokens,
          ...(options.system ? { instructions: options.system } : {}),
        },
        timeout.signal
      )
      if (typeof body.output_text === 'string') {
        return body.output_text
      }
      const output = Array.isArray(body.output) ? body.output : []
      return output
        .flatMap((item) => {
          if (typeof item !== 'object' || item === null) {
            return []
          }
          const content = (item as Record<string, unknown>).content
          if (!Array.isArray(content)) {
            return []
          }
          return content.flatMap((part) => {
            if (typeof part !== 'object' || part === null) {
              return []
            }
            const entry = part as Record<string, unknown>
            return typeof entry.text === 'string' ? [entry.text] : []
          })
        })
        .join('')
    }
    const body = await post(
      `${base}/chat/completions`,
      bearerHeader(apiKey),
      {
        model: modelId,
        max_tokens: maxTokens,
        ...(options.system
          ? {
              messages: [
                { role: 'system', content: options.system },
                { role: 'user', content: prompt },
              ],
            }
          : { messages: [{ role: 'user', content: prompt }] }),
      },
      timeout.signal
    )
    const choices = Array.isArray(body.choices) ? body.choices : []
    const first = choices[0]
    if (typeof first !== 'object' || first === null) {
      return ''
    }
    const message = (first as Record<string, unknown>).message
    if (typeof message !== 'object' || message === null) {
      return ''
    }
    const content = (message as Record<string, unknown>).content
    return typeof content === 'string' ? content : ''
  } finally {
    timeout.done()
  }
}
