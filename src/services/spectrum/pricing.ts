import type { MessageUsage } from '../api/types.js'
import type { UsageEstimate } from '../budget.js'
import type { ModelPricing } from './types.js'

/** 单价换算成「每百万 tokens」，与内置价格表同一口径 */
export const perMillion = (pricing: ModelPricing, price: number): number =>
  pricing.unit === 'per-1k' ? price * 1000 : price

/**
 * 按模型自己的用量模板估算一轮消耗：
 * 输入 = 未命中缓存 + 新建缓存，缓存命中单独按缓存输入价，
 * 输出按输出价；货币取模板上的换算单位。
 */
export const estimateWithPricing = (usage: MessageUsage, pricing: ModelPricing): UsageEstimate => {
  const inputPrice = perMillion(pricing, pricing.input)
  const outputPrice = perMillion(pricing, pricing.output)
  const cachePrice = perMillion(pricing, pricing.cache ? pricing.cacheInput : pricing.input)
  const cachedTokens = pricing.cache ? usage.cache_read_input_tokens : 0
  const missTokens =
    usage.input_tokens +
    usage.cache_creation_input_tokens +
    (pricing.cache ? 0 : usage.cache_read_input_tokens)
  const inputCost = (missTokens * inputPrice + cachedTokens * cachePrice) / 1_000_000
  const outputCost = (usage.output_tokens * outputPrice) / 1_000_000
  return {
    peak: false,
    input: {
      price: inputPrice,
      tokens: missTokens + cachedTokens,
      cost: inputCost,
      cachedTokens,
      missTokens,
    },
    output: { price: outputPrice, tokens: usage.output_tokens, cost: outputCost },
    total: inputCost + outputCost,
  }
}

export const currencySymbol = (currency: ModelPricing['currency']): string =>
  currency === 'USD' ? '$' : '¥'
