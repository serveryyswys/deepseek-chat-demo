/** 模型谱：提供商协议、提供商与模型配置 */

/** 兼容协议：Anthropic 原生（DeepSeek 同款）、OpenAI Chat、OpenAI Responses、Gemini */
export const PROTOCOLS = ['anthropic', 'openai-chat', 'openai-responses', 'gemini'] as const
export type Protocol = (typeof PROTOCOLS)[number]

export const isProtocol = (value: unknown): value is Protocol =>
  typeof value === 'string' && (PROTOCOLS as readonly string[]).includes(value)

/** 模型能力：决定能收什么、能做什么 */
export const CAPABILITIES = ['text', 'image', 'audio', 'video', 'tools'] as const
export type Capability = (typeof CAPABILITIES)[number]

export const isCapability = (value: unknown): value is Capability =>
  typeof value === 'string' && (CAPABILITIES as readonly string[]).includes(value)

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

export type ProviderConfig = {
  /** 提供商唯一 id，模型按它引用 */
  id: string
  name: string
  protocol: Protocol
  /** 接口根地址，例如 https://api.openai.com/v1 */
  baseUrl: string
  /** 预设来源，自定义提供商为空 */
  presetId?: string
}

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
  /** 最高思考等级，默认 3 */
  maxThinking: ThinkingLevel
  /** 自定义请求体参数，覆盖或追加到请求根上 */
  params: Record<string, ParamValue>
}

export const modelRef = (providerId: string, modelId: string): string => `${providerId}/${modelId}`
