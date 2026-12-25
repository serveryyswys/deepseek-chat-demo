import { create } from 'zustand'
import type { ChatModel, MessageUsage } from './api/types.js'
import { priceFor } from './pricing.js'
import { useSettings } from './settings.js'
import { activeModel, useSpectrum } from './spectrum/store.js'
import { billingOf } from './spectrum/types.js'

/** 高峰为北京时间周一至周五 9:00–12:00、14:00–18:00，其余按空闲计；单价见 services/pricing.ts */

/** 请求结束时是否处于高峰时段；周末全天按空闲计 */
const isPeakHour = (date: Date): boolean => {
  const day = date.getDay()
  if (day === 0 || day === 6) {
    return false
  }
  const minutes = date.getHours() * 60 + date.getMinutes()
  return (minutes >= 9 * 60 && minutes < 12 * 60) || (minutes >= 14 * 60 && minutes < 18 * 60)
}

const STORAGE_KEY = 'chat-demo:daily-spend'

const pad = (value: number) => String(value).padStart(2, '0')

/** 额度按本地时间每天 01:00 重置，所以「今天」从 01:00 起算，凌晨 0 点仍属于前一天 */
const RECOVERY_HOUR = 1
const DAY_MS = 86_400_000

/** 本地日期，用于跨天清零；以 01:00 为分界 */
export const todayKey = (at = Date.now()): string => {
  const now = new Date(at - RECOVERY_HOUR * 3_600_000)
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`
}

/** 下一次额度恢复的本地时间戳（01:00） */
export const nextRecoveryAt = (at = Date.now()): number => {
  const day = new Date(at - RECOVERY_HOUR * 3_600_000)
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), RECOVERY_HOUR)
  return start.getTime() + DAY_MS
}

/** 恢复时间：中文「YYYY 年 M 月 D 日 HH:mm」，英文用本地化长格式 */
export const formatRecoveryTime = (timestamp: number): string => {
  const date = new Date(timestamp)
  if (useSettings.getState().locale === 'zh-CN') {
    return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日 ${pad(date.getHours())}:${pad(date.getMinutes())}`
  }
  return date.toLocaleString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

type DailySpend = { date: string; cost: number }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const readSpend = (): DailySpend => {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (isRecord(raw) && raw.date === todayKey() && typeof raw.cost === 'number' && raw.cost >= 0) {
      return { date: todayKey(), cost: raw.cost }
    }
  } catch {
    // 存储不可用时只保留内存值
  }
  return { date: todayKey(), cost: 0 }
}

const writeSpend = (value: DailySpend) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
  } catch {
    // 写入失败时只更新内存
  }
}

/** 当日已消费金额（元），跨天自动归零 */
export const useDailySpend = create<DailySpend>(() => readSpend())

/** 合并同一轮的多次 usage：输入取最大，输出为累计值也取最大 */
export const mergeUsage = (current: MessageUsage | null, next: MessageUsage): MessageUsage => ({
  input_tokens: Math.max(current?.input_tokens ?? 0, next.input_tokens),
  cache_creation_input_tokens: Math.max(
    current?.cache_creation_input_tokens ?? 0,
    next.cache_creation_input_tokens
  ),
  cache_read_input_tokens: Math.max(
    current?.cache_read_input_tokens ?? 0,
    next.cache_read_input_tokens
  ),
  output_tokens: Math.max(current?.output_tokens ?? 0, next.output_tokens),
})

/** 模型用量模板命中的计价方式：常规价 / 区间价时段 / 峰价 / 谷价 */
export type PricingBasis = 'flat' | 'window' | 'peak' | 'valley'

export type UsageEstimate = {
  peak: boolean
  /** 按模型用量模板估算时记录命中的计价方式；内置价表不填 */
  basis?: PricingBasis
  input: {
    /** 缓存未命中单价（元 / 百万 tokens） */
    price: number
    /** 输入总 tokens，含缓存命中的部分 */
    tokens: number
    cost: number
    cachedTokens: number
    missTokens: number
  }
  output: { price: number; tokens: number; cost: number }
  total: number
}

/** 按官网单价估算一轮请求的明细，供防沉迷计费与「本轮消耗」浮层共用 */
export const estimateUsage = (
  usage: MessageUsage,
  model: ChatModel | null = 'deepseek-flash',
  at = Date.now()
): UsageEstimate => {
  const peak = isPeakHour(new Date(at))
  const price = priceFor(model)
  const cacheHit = peak ? price.cacheHit.peak : price.cacheHit.offPeak
  const cacheMiss = peak ? price.cacheMiss.peak : price.cacheMiss.offPeak
  const outputPrice = peak ? price.output.peak : price.output.offPeak
  const cachedTokens = usage.cache_read_input_tokens
  const missTokens = usage.input_tokens + usage.cache_creation_input_tokens
  const inputCost = (missTokens * cacheMiss + cachedTokens * cacheHit) / 1_000_000
  const outputCost = (usage.output_tokens * outputPrice) / 1_000_000
  return {
    peak,
    input: {
      price: cacheMiss,
      tokens: missTokens + cachedTokens,
      cost: inputCost,
      cachedTokens,
      missTokens,
    },
    output: { price: outputPrice, tokens: usage.output_tokens, cost: outputCost },
    total: inputCost + outputCost,
  }
}

/** 累加多轮请求的用量（工具往返每轮都会单独计费） */
export const sumUsage = (
  current: MessageUsage | null,
  next: MessageUsage | null
): MessageUsage | null => {
  if (!current) {
    return next
  }
  if (!next) {
    return current
  }
  return {
    input_tokens: current.input_tokens + next.input_tokens,
    cache_creation_input_tokens:
      current.cache_creation_input_tokens + next.cache_creation_input_tokens,
    cache_read_input_tokens: current.cache_read_input_tokens + next.cache_read_input_tokens,
    output_tokens: current.output_tokens + next.output_tokens,
  }
}

/** 按官网对应模型的单价估算本轮请求金额并累加到当天 */
export const addUsage = (usage: MessageUsage, model: ChatModel | null = 'deepseek-flash'): void => {
  const { total: cost } = estimateUsage(usage, model)
  if (!(cost > 0)) {
    return
  }
  const date = todayKey()
  const current = useDailySpend.getState()
  const next = { date, cost: (current.date === date ? current.cost : 0) + cost }
  writeSpend(next)
  useDailySpend.setState(next)
}

/** 资源包没有余额可查：强制走每日额度限制，即使防沉迷总开关没开 */
const packageBillingLimited = (): boolean => {
  if (!useSettings.getState().spectrumEnabled) {
    return false
  }
  const active = activeModel()
  return active !== null && billingOf(active.provider) === 'package'
}

/** 当日是否已达防沉迷额度；关闭防沉迷且当前不是资源包提供商时返回 false */
export const isDailyBudgetExhausted = (): boolean => {
  const { budgetLimitEnabled, budgetLimit } = useSettings.getState()
  if (!budgetLimitEnabled && !packageBillingLimited()) {
    return false
  }
  const { date, cost } = useDailySpend.getState()
  const spent = date === todayKey() ? cost : 0
  // 金额是浮点累计，留一点余量避免 0.9999999 判不到上限
  return spent + 1e-9 >= budgetLimit
}

/** 页面长时间开着时跨天清零；由 App 内的定时器调用 */
export const syncDailySpend = () => {
  const date = todayKey()
  if (useDailySpend.getState().date !== date) {
    const next = { date, cost: 0 }
    writeSpend(next)
    useDailySpend.setState(next)
  }
}

/** 订阅当日额度是否用完，供界面切换空态与提示条 */
export const useDailyLimitReached = (): boolean => {
  const enabled = useSettings((state) => state.budgetLimitEnabled)
  const limit = useSettings((state) => state.budgetLimit)
  const spectrumEnabled = useSettings((state) => state.spectrumEnabled)
  const spent = useDailySpend((state) => (state.date === todayKey() ? state.cost : 0))
  // 资源包提供商没有余额可查，只能按每日额度限制
  const packageLimited = useSpectrum((state) => {
    const model =
      state.models.find((item) => item.id === state.activeModelId && item.enabled) ??
      state.models.find((item) => item.enabled)
    const provider = model
      ? state.providers.find((item) => item.id === model.providerId)
      : undefined
    return provider ? billingOf(provider) === 'package' : false
  })
  return (enabled || (spectrumEnabled && packageLimited)) && spent + 1e-9 >= limit
}
