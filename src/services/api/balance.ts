import { ApiError, API_ORIGIN, request } from './client.js'

export type BalanceSnapshot = {
  /** 服务端判定的「余额是否可用」；false 即需要提示充值 */
  isAvailable: boolean
  /** 账户余额数值，厂商没给具体金额时为空 */
  amount?: number
  /** 余额币种，只在响应里明确给出时才有 */
  currency?: string
}

type BalanceResponse = { is_available?: unknown; balance_infos?: unknown }

/**
 * GET /user/balance 查询账户余额（不产生费用）。
 * 界面提示只需要 is_available；模型主动查询时连金额一起取回。
 */
export const fetchBalance = async (
  apiKey: string,
  signal?: AbortSignal
): Promise<BalanceSnapshot> => {
  const response = await request(`${API_ORIGIN}/user/balance`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
    signal,
  })
  const body: unknown = await response.json().catch(() => null)
  if (typeof body !== 'object' || body === null) {
    throw new ApiError('protocol', '')
  }
  const { is_available: isAvailable, balance_infos: infos } = body as BalanceResponse
  if (typeof isAvailable !== 'boolean') {
    throw new ApiError('protocol', '')
  }
  const first =
    Array.isArray(infos) && typeof infos[0] === 'object' && infos[0] !== null
      ? (infos[0] as Record<string, unknown>)
      : null
  const total = first?.total_balance
  const amount =
    typeof total === 'number'
      ? total
      : typeof total === 'string' && total.trim() !== ''
        ? Number(total)
        : null
  const currency = typeof first?.currency === 'string' ? first.currency : ''
  return {
    isAvailable,
    ...(amount !== null && Number.isFinite(amount) ? { amount } : {}),
    ...(currency ? { currency } : {}),
  }
}

/** 该厂商没有公开的余额接口：不轮询，避免把 404 当成余额正常或不足 */
export class BalanceUnsupportedError extends Error {}

type BalanceKind = 'deepseek' | 'moonshot' | 'siliconflow' | 'openrouter'

/** 余额接口按厂商域名识别，自定义的兼容地址只要指向同一家也能用 */
const KIND_HOSTS: ReadonlyArray<readonly [BalanceKind, RegExp]> = [
  ['deepseek', /(^|\.)deepseek\.com$/i],
  ['moonshot', /(^|\.)moonshot\.(cn|ai)$/i],
  ['siliconflow', /(^|\.)siliconflow\.(cn|com)$/i],
  ['openrouter', /(^|\.)openrouter\.ai$/i],
]

const KIND_PRESETS: Record<string, BalanceKind> = {
  deepseek: 'deepseek',
  'deepseek-openai': 'deepseek',
  'deepseek-responses': 'deepseek',
  moonshot: 'moonshot',
  siliconflow: 'siliconflow',
  openrouter: 'openrouter',
}

/** 各家余额接口的路径（相对站点根） */
const KIND_PATHS: Record<BalanceKind, string> = {
  deepseek: '/user/balance',
  moonshot: '/v1/users/me/balance',
  siliconflow: '/v1/user/info',
  openrouter: '/api/v1/key',
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null

const asNumber = (value: unknown): number | null => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

const hostOf = (baseUrl: string): string | null => {
  try {
    return new URL(baseUrl).hostname
  } catch {
    return null
  }
}

const originOf = (baseUrl: string): string | null => {
  try {
    return new URL(baseUrl).origin
  } catch {
    return null
  }
}

type ProviderRef = { presetId?: string; baseUrl: string }

const kindOf = (provider: ProviderRef): BalanceKind | null => {
  const host = hostOf(provider.baseUrl)
  if (host) {
    const matched = KIND_HOSTS.find(([, pattern]) => pattern.test(host))
    if (matched) {
      return matched[0]
    }
  }
  return provider.presetId ? (KIND_PRESETS[provider.presetId] ?? null) : null
}

/** 该提供商能否查询余额：未知厂商返回 null，不轮询也不误报 */
export const balanceKindOf = (provider: ProviderRef): BalanceKind | null => kindOf(provider)

const parse = (kind: BalanceKind, body: Record<string, unknown> | null): BalanceSnapshot => {
  if (!body) {
    throw new ApiError('protocol', '')
  }
  if (kind === 'deepseek') {
    const available = body.is_available
    if (typeof available !== 'boolean') {
      throw new ApiError('protocol', '')
    }
    // balance_infos[0] 带币种与总额；多币种时取第一条
    const infos = Array.isArray(body.balance_infos) ? body.balance_infos : []
    const first = asRecord(infos[0])
    const amount = asNumber(first?.total_balance)
    const currency = typeof first?.currency === 'string' ? first.currency : ''
    return {
      isAvailable: available,
      ...(amount !== null ? { amount } : {}),
      ...(currency ? { currency } : {}),
    }
  }
  const data = asRecord(body.data)
  if (!data) {
    throw new ApiError('protocol', '')
  }
  if (kind === 'moonshot') {
    // available_balance <= 0 时推理接口会返回 exceeded_current_quota_error
    const balance = asNumber(data.available_balance)
    if (balance === null) {
      throw new ApiError('protocol', '')
    }
    return { isAvailable: balance > 0, amount: balance }
  }
  if (kind === 'siliconflow') {
    const balance =
      asNumber(data.totalBalance) ?? asNumber(data.balance) ?? asNumber(data.chargeBalance)
    if (balance === null) {
      throw new ApiError('protocol', '')
    }
    return { isAvailable: balance > 0, amount: balance }
  }
  // OpenRouter：limit_remaining 与 effective_budget.remaining_usd 为 null 表示不限额度
  const keyRemaining = asNumber(data.limit_remaining)
  const budgetRemaining = asNumber(asRecord(data.effective_budget)?.remaining_usd)
  const remainings = [keyRemaining, budgetRemaining].filter(
    (value): value is number => value !== null
  )
  if (remainings.length === 0) {
    return { isAvailable: true }
  }
  return {
    isAvailable: remainings.every((value) => value > 0),
    amount: Math.min(...remainings),
    currency: 'USD',
  }
}

/**
 * 按提供商查询余额：DeepSeek / Moonshot / 硅基流动 / OpenRouter，
 * 其余厂商没有公开接口，抛 BalanceUnsupportedError 由调用方停止轮询。
 */
export const fetchProviderBalance = async (
  provider: ProviderRef,
  apiKey: string,
  signal?: AbortSignal
): Promise<BalanceSnapshot> => {
  const kind = kindOf(provider)
  const origin = originOf(provider.baseUrl)
  if (!kind || !origin) {
    throw new BalanceUnsupportedError(provider.baseUrl)
  }
  const key = apiKey.trim()
  const response = await request(`${origin}${KIND_PATHS[kind]}`, {
    method: 'GET',
    headers: {
      // 免鉴权的本机服务不带任何凭据
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
      Accept: 'application/json',
    },
    signal,
  })
  const body = asRecord(await response.json().catch(() => null))
  return parse(kind, body)
}
