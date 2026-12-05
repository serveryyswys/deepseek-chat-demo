import type { Capability, Protocol, ThinkingLevel } from './types.js'

/**
 * 内置提供商预设：点一下就能加，只要再填 API Key。
 * baseUrl 是对话接口的根地址，协议不同路径不同，由适配器追加 /messages、/chat/completions 等。
 */
export type ProviderPreset = {
  presetId: string
  name: string
  protocol: Protocol
  baseUrl: string
  /** 卡片上的分组：官方 / 聚合 / 国内 */
  group: 'official' | 'aggregator' | 'region' | 'local'
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    presetId: 'deepseek',
    name: 'DeepSeek',
    protocol: 'anthropic',
    baseUrl: 'https://api.deepseek.com/anthropic/v1',
    group: 'official',
  },
  {
    presetId: 'deepseek-openai',
    name: 'DeepSeek（OpenAI 兼容）',
    protocol: 'openai-chat',
    baseUrl: 'https://api.deepseek.com/v1',
    group: 'official',
  },
  {
    presetId: 'openai',
    name: 'OpenAI',
    protocol: 'openai-responses',
    baseUrl: 'https://api.openai.com/v1',
    group: 'official',
  },
  {
    presetId: 'openai-compatible',
    name: 'OpenAI 兼容',
    protocol: 'openai-chat',
    baseUrl: 'https://api.openai.com/v1',
    group: 'official',
  },
  {
    presetId: 'anthropic',
    name: 'Anthropic',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    group: 'official',
  },
  {
    presetId: 'gemini',
    name: 'Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    group: 'official',
  },
  {
    presetId: 'openrouter',
    name: 'OpenRouter',
    protocol: 'openai-chat',
    baseUrl: 'https://openrouter.ai/api/v1',
    group: 'aggregator',
  },
  {
    presetId: 'siliconflow',
    name: '硅基流动',
    protocol: 'openai-chat',
    baseUrl: 'https://api.siliconflow.cn/v1',
    group: 'aggregator',
  },
  {
    presetId: '302ai',
    name: '302.AI',
    protocol: 'openai-chat',
    baseUrl: 'https://api.302.ai/v1',
    group: 'aggregator',
  },
  {
    presetId: 'aihubmix',
    name: 'AiHubMix',
    protocol: 'openai-chat',
    baseUrl: 'https://aihubmix.com/v1',
    group: 'aggregator',
  },
  {
    presetId: 'moonshot',
    name: 'Kimi（月之暗面）',
    protocol: 'openai-chat',
    baseUrl: 'https://api.moonshot.cn/v1',
    group: 'region',
  },
  {
    presetId: 'zhipu',
    name: '智谱 GLM',
    protocol: 'openai-chat',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    group: 'region',
  },
  {
    presetId: 'dashscope',
    name: '通义千问',
    protocol: 'openai-chat',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    group: 'region',
  },
  {
    presetId: 'ark',
    name: '豆包（火山方舟）',
    protocol: 'openai-chat',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    group: 'region',
  },
  {
    presetId: 'minimax',
    name: 'MiniMax',
    protocol: 'openai-chat',
    baseUrl: 'https://api.minimax.chat/v1',
    group: 'region',
  },
  {
    presetId: 'hunyuan',
    name: '腾讯混元',
    protocol: 'openai-chat',
    baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    group: 'region',
  },
  {
    presetId: 'baichuan',
    name: '百川智能',
    protocol: 'openai-chat',
    baseUrl: 'https://api.baichuan-ai.com/v1',
    group: 'region',
  },
  {
    presetId: 'ollama',
    name: 'Ollama（本机）',
    protocol: 'openai-chat',
    baseUrl: 'http://localhost:11434/v1',
    group: 'local',
  },
]

export const findPreset = (presetId: string | undefined): ProviderPreset | undefined =>
  PROVIDER_PRESETS.find((preset) => preset.presetId === presetId)

/** 内置模型条目：上下文大小与最高思考等级按公开资料整理，可随时手改 */
export type CatalogModel = {
  presetId: string
  modelId: string
  name: string
  capabilities: Capability[]
  /** 上下文窗口（token） */
  contextSize: number
  maxThinking: ThinkingLevel
}

const text = ['text'] as Capability[]
const textTools = ['text', 'tools'] as Capability[]
const visionTools = ['text', 'image', 'tools'] as Capability[]
/** 能看视频的模型：Gemini、Qwen-VL、豆包 Seed 这类原生多模态 */
const videoTools = ['text', 'image', 'video', 'tools'] as Capability[]

/**
 * 已知模型的能力、上下文与最高思考等级。
 * 上下文上限与思考档位按各厂商公开文档整理，未收录的模型添加时留空：
 * 界面按「未知」显示，请求按 8K 上下文、3 级思考处理。
 */
export const CATALOG: readonly CatalogModel[] = [
  // DeepSeek
  {
    presetId: 'deepseek',
    modelId: 'deepseek-flash',
    name: 'DeepSeek-V4.1-Flash',
    capabilities: visionTools,
    contextSize: 1_000_000,
    maxThinking: 3,
  },
  {
    presetId: 'deepseek',
    modelId: 'deepseek-v4-pro',
    name: 'DeepSeek-V4-Pro',
    capabilities: visionTools,
    contextSize: 1_000_000,
    maxThinking: 3,
  },
  // OpenAI
  {
    presetId: 'openai',
    modelId: 'gpt-5.1',
    name: 'GPT-5.1',
    capabilities: visionTools,
    contextSize: 400_000,
    maxThinking: 3,
  },
  {
    presetId: 'openai',
    modelId: 'gpt-5',
    name: 'GPT-5',
    capabilities: visionTools,
    contextSize: 400_000,
    maxThinking: 3,
  },
  {
    presetId: 'openai',
    modelId: 'gpt-5-mini',
    name: 'GPT-5 mini',
    capabilities: visionTools,
    contextSize: 400_000,
    maxThinking: 3,
  },
  {
    presetId: 'openai',
    modelId: 'gpt-4.1',
    name: 'GPT-4.1',
    capabilities: visionTools,
    contextSize: 1_047_576,
    maxThinking: 0,
  },
  {
    presetId: 'openai',
    modelId: 'gpt-4o',
    name: 'GPT-4o',
    capabilities: visionTools,
    contextSize: 128_000,
    maxThinking: 0,
  },
  {
    presetId: 'openai',
    modelId: 'o3',
    name: 'o3',
    capabilities: visionTools,
    contextSize: 200_000,
    maxThinking: 3,
  },
  {
    presetId: 'openai',
    modelId: 'o4-mini',
    name: 'o4-mini',
    capabilities: visionTools,
    contextSize: 200_000,
    maxThinking: 3,
  },
  // Anthropic
  {
    presetId: 'anthropic',
    modelId: 'claude-sonnet-4-5',
    name: 'Claude Sonnet 4.5',
    capabilities: visionTools,
    contextSize: 200_000,
    maxThinking: 3,
  },
  {
    presetId: 'anthropic',
    modelId: 'claude-opus-4-1',
    name: 'Claude Opus 4.1',
    capabilities: visionTools,
    contextSize: 200_000,
    maxThinking: 3,
  },
  {
    presetId: 'anthropic',
    modelId: 'claude-haiku-4-5',
    name: 'Claude Haiku 4.5',
    capabilities: visionTools,
    contextSize: 200_000,
    maxThinking: 2,
  },
  // Gemini
  {
    presetId: 'gemini',
    modelId: 'gemini-2.5-pro',
    name: 'Gemini 2.5 Pro',
    capabilities: videoTools,
    contextSize: 1_048_576,
    maxThinking: 3,
  },
  {
    presetId: 'gemini',
    modelId: 'gemini-2.5-flash',
    name: 'Gemini 2.5 Flash',
    capabilities: videoTools,
    contextSize: 1_048_576,
    maxThinking: 3,
  },
  // Kimi
  {
    presetId: 'moonshot',
    modelId: 'kimi-k2-0905-preview',
    name: 'Kimi K2',
    capabilities: textTools,
    contextSize: 256_000,
    maxThinking: 1,
  },
  {
    presetId: 'moonshot',
    modelId: 'moonshot-v1-128k',
    name: 'Moonshot v1 128K',
    capabilities: text,
    contextSize: 128_000,
    maxThinking: 0,
  },
  // 智谱
  {
    presetId: 'zhipu',
    modelId: 'glm-4.6',
    name: 'GLM-4.6',
    capabilities: textTools,
    contextSize: 200_000,
    maxThinking: 2,
  },
  {
    presetId: 'zhipu',
    modelId: 'glm-4.5-air',
    name: 'GLM-4.5 Air',
    capabilities: textTools,
    contextSize: 128_000,
    maxThinking: 1,
  },
  // 通义千问
  {
    presetId: 'dashscope',
    modelId: 'qwen3-max',
    name: 'Qwen3 Max',
    capabilities: textTools,
    contextSize: 262_144,
    maxThinking: 3,
  },
  {
    presetId: 'dashscope',
    modelId: 'qwen3-vl-plus',
    name: 'Qwen3-VL Plus',
    capabilities: videoTools,
    contextSize: 262_144,
    maxThinking: 3,
  },
  // 豆包
  {
    presetId: 'ark',
    modelId: 'doubao-seed-1-6-251015',
    name: '豆包 Seed 1.6',
    capabilities: videoTools,
    contextSize: 256_000,
    maxThinking: 3,
  },
  // MiniMax
  {
    presetId: 'minimax',
    modelId: 'MiniMax-M2',
    name: 'MiniMax M2',
    capabilities: textTools,
    contextSize: 204_800,
    maxThinking: 2,
  },
]

export const findCatalog = (providerId: string, modelId: string): CatalogModel | undefined =>
  CATALOG.find((item) => item.presetId === providerId && item.modelId === modelId)
