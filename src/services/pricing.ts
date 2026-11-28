import type { ChatModel } from './api/types.js'

/** 元 / 百万 tokens；空闲时段为高峰时段的半价 */
export type ModelPrice = {
  cacheHit: { offPeak: number; peak: number }
  cacheMiss: { offPeak: number; peak: number }
  output: { offPeak: number; peak: number }
}

/**
 * 各模型单价，手动跟随官网「模型 & 价格」页维护：
 * https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
 * 高峰为北京时间周一至周五 9:00–12:00、14:00–18:00，其余时段按空闲计。
 */
export const MODEL_PRICES: Record<ChatModel, ModelPrice> = {
  'deepseek-flash': {
    cacheHit: { offPeak: 0.02, peak: 0.04 },
    cacheMiss: { offPeak: 1, peak: 2 },
    output: { offPeak: 4, peak: 8 },
  },
  'deepseek-v4-pro': {
    cacheHit: { offPeak: 0.15, peak: 0.3 },
    cacheMiss: { offPeak: 4.5, peak: 9 },
    output: { offPeak: 13.5, peak: 27 },
  },
}

/** 取某个模型的单价；未知模型按 deepseek-flash 计 */
export const priceFor = (model: ChatModel | null | undefined): ModelPrice =>
  MODEL_PRICES[model ?? 'deepseek-flash'] ?? MODEL_PRICES['deepseek-flash']
