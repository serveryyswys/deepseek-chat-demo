import type { MessageUsage } from '../api/types.js'
import type { UsageEstimate } from '../budget.js'
import type { ModelPricing } from './types.js'

/** 单价换算成「每百万 tokens」，与内置价格表同一口径 */
export const perMillion = (pricing: ModelPricing, price: number): number =>
  pricing.unit === 'per-1k' ? price * 1000 : price

/** HH:MM 转成当天分钟数 */
const toMinutes = (value: string): number => {
  const [hour, minute] = value.split(':')
  return Number(hour) * 60 + Number(minute)
}

/** 取某个时刻生效的单价：区间价命中某个时段就用它，没命中用常规价 */
const priceAt = (
  pricing: ModelPricing,
  at: number
): { input: number; output: number; cacheInput: number } => {
  if (pricing.mode === 'window') {
    const date = new Date(at)
    const now = date.getHours() * 60 + date.getMinutes()
    const hit = pricing.windows.find((item) => {
      const start = toMinutes(item.start)
      const end = toMinutes(item.end)
      if (start === end) {
        return false
      }
      // 结束早于开始表示跨零点
      return start < end ? now >= start && now < end : now >= start || now < end
    })
    if (hit) {
      return {
        input: hit.input,
        output: hit.output,
        cacheInput: pricing.cache ? hit.cacheInput : hit.input,
      }
    }
  }
  return {
    input: pricing.input,
    output: pricing.output,
    cacheInput: pricing.cache ? pricing.cacheInput : pricing.input,
  }
}

/**
 * 按模型自己的用量模板估算一轮消耗：
 * 输入 = 未命中缓存 + 新建缓存，缓存命中单独按缓存输入价，
 * 输出按输出价；货币取模板上的换算单位。
 * 区间价按请求时刻（at）落在哪个时段取价，时段外沿用常规价。
 */
export const estimateWithPricing = (
  usage: MessageUsage,
  pricing: ModelPricing,
  at = Date.now()
): UsageEstimate => {
  const price = priceAt(pricing, at)
  const inputPrice = perMillion(pricing, price.input)
  const outputPrice = perMillion(pricing, price.output)
  const cachePrice = perMillion(pricing, price.cacheInput)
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
