import type { Protocol } from './types.js'

/** 模型配置里可按协议动态展示的参数 */
export type ParamField = {
  key: string
  label: string
  kind: 'number' | 'select'
  min?: number
  max?: number
  step?: number
  options?: { value: string; label: string }[]
  hint?: string
}

const numberField = (
  key: string,
  label: string,
  min: number,
  max: number,
  step = 0.1
): ParamField => ({ key, label, kind: 'number', min, max, step })

/**
 * 按协议与模型是否支持思考，决定要展示哪些参数。
 * 只列该协议真正认得的字段，避免把 OpenAI 的参数发给 Gemini。
 */
export const paramFields = (protocol: Protocol, reasoning: boolean): ParamField[] => {
  const common: ParamField[] = [
    numberField('temperature', 'Temperature', 0, 2, 0.1),
    numberField('topP', 'Top P', 0, 1, 0.01),
  ]
  if (protocol === 'gemini') {
    return [
      ...common,
      numberField('topK', 'Top K', 1, 100, 1),
      numberField('seed', 'Seed', 0, 2_147_483_647, 1),
      ...(reasoning
        ? [
            {
              key: 'thinkingBudget',
              label: 'Thinking budget',
              kind: 'number',
              min: 0,
              max: 65536,
              step: 1024,
            } as ParamField,
          ]
        : []),
    ]
  }
  if (protocol === 'anthropic') {
    return [
      ...common,
      numberField('topK', 'Top K', 1, 500, 1),
      ...(reasoning
        ? [
            {
              key: 'reasoningEffort',
              label: 'Reasoning effort',
              kind: 'select',
              options: [
                { value: 'low', label: 'low' },
                { value: 'high', label: 'high' },
                { value: 'max', label: 'max' },
              ],
            } as ParamField,
            numberField('thinkingBudget', 'Thinking budget', 1024, 65536, 1024),
          ]
        : []),
    ]
  }
  if (protocol === 'openai-responses') {
    return [
      ...common,
      numberField('seed', 'Seed', 0, 2_147_483_647, 1),
      ...(reasoning
        ? [
            {
              key: 'reasoningEffort',
              label: 'Reasoning effort',
              kind: 'select',
              options: [
                { value: 'low', label: 'low' },
                { value: 'medium', label: 'medium' },
                { value: 'high', label: 'high' },
              ],
            } as ParamField,
          ]
        : []),
    ]
  }
  return [
    ...common,
    numberField('frequencyPenalty', 'Frequency penalty', -2, 2, 0.1),
    numberField('presencePenalty', 'Presence penalty', -2, 2, 0.1),
    numberField('seed', 'Seed', 0, 2_147_483_647, 1),
    ...(reasoning
      ? [
          {
            key: 'reasoningEffort',
            label: 'Reasoning effort',
            kind: 'select',
            options: [
              { value: 'low', label: 'low' },
              { value: 'medium', label: 'medium' },
              { value: 'high', label: 'high' },
            ],
          } as ParamField,
        ]
      : []),
  ]
}

const text = (params: Record<string, unknown>, key: string): string | undefined => {
  const value = params[key]
  return typeof value === 'string' ? value : undefined
}

const num = (params: Record<string, unknown>, key: string): number | undefined => {
  const value = params[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** 只由界面管理的参数名，其余键原样透传 */
export const PARAM_KEYS = new Set([
  'temperature',
  'topP',
  'topK',
  'seed',
  'stop',
  'reasoningEffort',
  'thinkingBudget',
  'frequencyPenalty',
  'presencePenalty',
])

const passthrough = (params: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(params).filter(([key]) => !PARAM_KEYS.has(key)))

export const protocolParams = (
  protocol: Protocol,
  params: Record<string, unknown>
): Record<string, unknown> => {
  const effort = text(params, 'reasoningEffort')
  const temperature = num(params, 'temperature')
  const topP = num(params, 'topP')
  const topK = num(params, 'topK')
  const seed = num(params, 'seed')
  const budget = num(params, 'thinkingBudget')
  const stop = text(params, 'stop')
  const stopList = stop
    ? stop
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    : undefined
  if (protocol === 'gemini') {
    return {
      ...passthrough(params),
      generationConfig: {
        ...(temperature === undefined ? {} : { temperature }),
        ...(topP === undefined ? {} : { topP }),
        ...(topK === undefined ? {} : { topK }),
        ...(seed === undefined ? {} : { seed }),
        ...(stopList?.length ? { stopSequences: stopList } : {}),
        ...(budget === undefined || budget <= 0
          ? {}
          : { thinkingConfig: { thinkingBudget: budget } }),
      },
    }
  }
  if (protocol === 'anthropic') {
    return {
      ...passthrough(params),
      ...(temperature === undefined ? {} : { temperature }),
      ...(topP === undefined ? {} : { top_p: topP }),
      ...(topK === undefined ? {} : { top_k: topK }),
      ...(stopList?.length ? { stop_sequences: stopList } : {}),
      ...(effort ? { reasoning_effort: effort } : {}),
      ...(budget && budget > 0 ? { thinking: { type: 'enabled', budget_tokens: budget } } : {}),
    }
  }
  if (protocol === 'openai-responses') {
    return {
      ...passthrough(params),
      ...(temperature === undefined ? {} : { temperature }),
      ...(topP === undefined ? {} : { top_p: topP }),
      ...(topK === undefined ? {} : { top_k: topK }),
      ...(seed === undefined ? {} : { seed }),
      ...(effort ? { reasoning: { effort } } : {}),
    }
  }
  return {
    ...passthrough(params),
    ...(temperature === undefined ? {} : { temperature }),
    ...(topP === undefined ? {} : { top_p: topP }),
    ...(topK === undefined ? {} : { top_k: topK }),
    ...(seed === undefined ? {} : { seed }),
    ...(stopList?.length ? { stop: stopList } : {}),
    ...(effort ? { reasoning_effort: effort } : {}),
    ...(num(params, 'frequencyPenalty') === undefined
      ? {}
      : { frequency_penalty: num(params, 'frequencyPenalty') }),
    ...(num(params, 'presencePenalty') === undefined
      ? {}
      : { presence_penalty: num(params, 'presencePenalty') }),
  }
}
