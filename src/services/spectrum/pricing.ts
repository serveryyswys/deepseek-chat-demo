import type { MessageUsage } from '../api/types.js'
import type { PricingBasis, UsageEstimate } from '../budget.js'
import type { ModelPricing, PeakRule, PriceRate, PriceWindow } from './types.js'

/** 单价换算成「每百万 tokens」，与内置价格表同一口径 */
export const perMillion = (pricing: ModelPricing, price: number): number =>
  pricing.unit === 'per-1k' ? price * 1000 : price

/** HH:MM 转成当天分钟数 */
const toMinutes = (value: string): number => {
  const [hour, minute] = value.split(':')
  return Number(hour) * 60 + Number(minute)
}

/** 区间价时段的问题类型 */
export type WindowIssue = 'empty' | 'days' | 'invalid' | 'overlap' | 'gap'

/** 单个时段在「当天」覆盖的分钟区间：起止相同为全天，结束早于开始跨零点拆两段 */
const spansOf = (item: PriceWindow): { start: number; end: number }[] => {
  const start = toMinutes(item.start)
  const end = toMinutes(item.end)
  if (start === end) {
    return [{ start: 0, end: 1440 }]
  }
  if (start < end) {
    return [{ start, end }]
  }
  // 结束是 00:00 时只覆盖到当天结束，不产生空段
  if (end === 0) {
    return [{ start, end: 1440 }]
  }
  return [
    { start, end: 1440 },
    { start: 0, end },
  ]
}

/** 区间价时段校验：每一天（按适用星期）都要首尾相接覆盖全天且不重合，返回问题类型，null 表示通过 */
export const checkWindows = (windows: PriceWindow[]): WindowIssue | null => {
  if (windows.length === 0) {
    return 'empty'
  }
  const clock = /^([01]\d|2[0-3]):[0-5]\d$/
  for (const item of windows) {
    if (!clock.test(item.start) || !clock.test(item.end)) {
      return 'invalid'
    }
    if (!Array.isArray(item.days) || item.days.length === 0) {
      return 'days'
    }
  }
  for (let day = 0; day < 7; day += 1) {
    const spans = windows
      .filter((item) => item.days.includes(day))
      .flatMap((item) => spansOf(item))
      .sort((a, b) => a.start - b.start)
    let cursor = 0
    for (const span of spans) {
      if (span.start < cursor) {
        return 'overlap'
      }
      if (span.start > cursor) {
        return 'gap'
      }
      cursor = span.end
    }
    if (cursor !== 1440) {
      return 'gap'
    }
  }
  return null
}

/** 峰谷定价峰时段校验：每个峰时段需勾星期、时间格式正确；返回问题类型，null 表示通过 */
export const checkPeaks = (peaks: PeakRule[]): 'days' | 'invalid' | null => {
  const clock = /^([01]\d|2[0-3]):[0-5]\d$/
  for (const item of peaks) {
    if (!clock.test(item.start) || !clock.test(item.end)) {
      return 'invalid'
    }
    if (!Array.isArray(item.days) || item.days.length === 0) {
      return 'days'
    }
  }
  return null
}

/** 某条时段规则是否命中给定时刻：星期匹配且时间在范围内；起止相同为全天，结束早于开始跨零点 */
const matches = (rule: { days: number[]; start: string; end: string }, date: Date): boolean => {
  if (!rule.days.includes(date.getDay())) {
    return false
  }
  const now = date.getHours() * 60 + date.getMinutes()
  const start = toMinutes(rule.start)
  const end = toMinutes(rule.end)
  if (start === end) {
    return true
  }
  return start < end ? now >= start && now < end : now >= start || now < end
}

type PriceHit = PriceRate & { basis: PricingBasis }

const rateOf = (pricing: ModelPricing, rate: PriceRate): PriceRate => ({
  input: rate.input,
  output: rate.output,
  cacheInput: pricing.cache ? rate.cacheInput : rate.input,
  cacheOutput: pricing.cache ? rate.cacheOutput : rate.output,
})

/**
 * 取某个时刻生效的单价与命中类型：
 * 常规价直接用一套；区间价命中时段用时段价，没命中回退常规价；
 * 峰谷定价命中任一峰时段用峰价，否则用谷价。
 */
const priceAt = (pricing: ModelPricing, at: number): PriceHit => {
  const date = new Date(at)
  if (pricing.mode === 'window') {
    const hit = pricing.windows.find((item) => matches(item, date))
    if (hit) {
      return { ...rateOf(pricing, hit), basis: 'window' }
    }
  }
  if (pricing.mode === 'peak') {
    const hit = pricing.peaks.some((item) => matches(item, date))
    return hit
      ? { ...rateOf(pricing, pricing.peak), basis: 'peak' }
      : { ...rateOf(pricing, pricing.valley), basis: 'valley' }
  }
  return { ...rateOf(pricing, pricing), basis: 'flat' }
}

/**
 * 按模型自己的用量模板估算一轮消耗：
 * 输入 = 未命中缓存 + 新建缓存，缓存命中单独按缓存输入价，
 * 输出按输出价；货币取模板上的换算单位。
 * 取价按请求时刻（at）判断，结果附带命中的计价方式（basis）供浮层展示。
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
    peak: price.basis === 'peak',
    basis: price.basis,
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
