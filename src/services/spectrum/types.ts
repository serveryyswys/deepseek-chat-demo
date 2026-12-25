/** 模型谱：提供商协议、提供商与模型配置 */

/** 兼容协议：Anthropic 原生（DeepSeek 同款）、OpenAI Chat、OpenAI Responses、Gemini */
export const PROTOCOLS = ['anthropic', 'openai-chat', 'openai-responses', 'gemini'] as const
export type Protocol = (typeof PROTOCOLS)[number]

export const isProtocol = (value: unknown): value is Protocol =>
  typeof value === 'string' && (PROTOCOLS as readonly string[]).includes(value)

/** 模型能力：决定能收什么、能做什么 */
export const CAPABILITIES = ['text', 'image', 'audio', 'tools'] as const
export type Capability = (typeof CAPABILITIES)[number]

export const isCapability = (value: unknown): value is Capability =>
  typeof value === 'string' && (CAPABILITIES as readonly string[]).includes(value)

/** 能力徽章与勾选项的显示顺序 */
export const CAPABILITY_ORDER: readonly Capability[] = ['text', 'image', 'audio', 'tools']

/** 最高思考等级：0 不支持思考，1–3 对应 low / high / max */
export type ThinkingLevel = 0 | 1 | 2 | 3

/** 自定义请求体参数：值可以是任意 JSON */
export type ParamValue =
  | string
  | number
  | boolean
  | null
  | ParamValue[]
  | { [key: string]: ParamValue }

/**
 * 计价模式：两种模式用的不是同一个接口（如 Coding Plan 有独立地址与 Key），
 * 按量计费查余额；资源包没有余额，按每日额度限制。
 */
export const BILLING_MODES = ['usage', 'package'] as const
export type BillingMode = (typeof BILLING_MODES)[number]

export const isBillingMode = (value: unknown): value is BillingMode =>
  typeof value === 'string' && (BILLING_MODES as readonly string[]).includes(value)

export type ProviderConfig = {
  /** 提供商唯一 id，模型按它引用 */
  id: string
  name: string
  protocol: Protocol
  /** 接口根地址，例如 https://api.openai.com/v1 */
  baseUrl: string
  /** 预设来源，自定义提供商为空 */
  presetId?: string
  /** 单次请求超时（秒） */
  timeoutSeconds: number
  /** 计价模式，缺省按「按量计费」处理 */
  billing?: BillingMode
}

/** 读取计价模式：旧数据没有该字段时按按量计费 */
export const billingOf = (provider: { billing?: BillingMode }): BillingMode =>
  provider.billing ?? 'usage'

/** 计价单位：每百万 Token / 每千 Token */
export const PRICE_UNITS = ['per-1m', 'per-1k'] as const
export type PriceUnit = (typeof PRICE_UNITS)[number]

/** 金额货币：换算单位，默认人民币 */
export const CURRENCIES = ['CNY', 'USD'] as const
export type Currency = (typeof CURRENCIES)[number]

/** 计价方式：常规价一套单价；区间价按时段各用各的单价；峰谷定价命中峰时段按峰价，其余按谷价 */
export const PRICING_MODES = ['flat', 'window', 'peak'] as const
export type PricingMode = (typeof PRICING_MODES)[number]

/** 区间价的一个时段：本地时间 HH:MM，含开始不含结束；起止相同表示全天，结束早于开始表示跨零点 */
export type PriceWindow = {
  /** 生效的星期，0=周日、1=周一 … 6=周六，与 Date.getDay() 一致；按命中时刻所在的那天判断 */
  days: number[]
  start: string
  end: string
  input: number
  output: number
  cacheInput: number
  cacheOutput: number
}

/** 一组单价：峰谷定价的峰价、谷价各用一组 */
export type PriceRate = {
  input: number
  output: number
  cacheInput: number
  cacheOutput: number
}

/** 峰谷定价的峰时段：适用星期 + 时间范围，不含价格；未命中任何峰时段时按谷价 */
export type PeakRule = {
  /** 生效的星期，0=周日、1=周一 … 6=周六，与 Date.getDay() 一致 */
  days: number[]
  start: string
  end: string
}

/** 模型的用量模板：单价按上面选的单位书写，缓存价格可选 */
export type ModelPricing = {
  enabled: boolean
  mode: PricingMode
  /** 模型是否支持缓存价格 */
  cache: boolean
  input: number
  output: number
  cacheInput: number
  cacheOutput: number
  unit: PriceUnit
  currency: Currency
  /** 区间价模式的时段；没有命中时用上面的常规价 */
  windows: PriceWindow[]
  /** 峰谷定价：峰价、谷价与多个峰时段（周 + 时间组） */
  peak: PriceRate
  valley: PriceRate
  peaks: PeakRule[]
}

export const emptyPricing = (): ModelPricing => ({
  enabled: false,
  mode: 'flat',
  cache: false,
  input: 0,
  output: 0,
  cacheInput: 0,
  cacheOutput: 0,
  unit: 'per-1m',
  currency: 'CNY',
  windows: [],
  peak: { input: 0, output: 0, cacheInput: 0, cacheOutput: 0 },
  valley: { input: 0, output: 0, cacheInput: 0, cacheOutput: 0 },
  peaks: [],
})

export type ModelConfig = {
  /** 全局唯一：providerId/modelId */
  id: string
  providerId: string
  /** 请求里使用的模型 id */
  modelId: string
  /** 界面显示名 */
  name: string
  enabled: boolean
  capabilities: Capability[]
  /** 上下文窗口（token），0 表示未知，按 8K 处理 */
  contextSize: number
  /** 单次请求最多输出（token），0 表示用接口默认 */
  maxOutput: number
  /** 最高思考等级，默认 3 */
  maxThinking: ThinkingLevel
  /** 自定义请求体参数，覆盖或追加到请求根上 */
  params: Record<string, ParamValue>
  /** DeepSeek 原生接口：服务端工具、标题与安全审核只在这一类模型上可用 */
  native: boolean
  /** 是否带内容安全审核参数（仅原生 DeepSeek 模型） */
  safety: boolean
  /** 用量模板：开启后本轮消耗按这里的单价估算 */
  pricing: ModelPricing
  /** 趣味项：让 DeepSeek 在 Anthropic 协议下自称 Claude */
  roleplay?: 'claude'
}

export const modelRef = (providerId: string, modelId: string): string => `${providerId}/${modelId}`
