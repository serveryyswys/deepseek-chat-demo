import { ApiError, API_ORIGIN, request } from './client.js'

export type BalanceSnapshot = {
  /** 服务端判定的「余额是否可用」；false 即需要提示充值 */
  isAvailable: boolean
}

type BalanceResponse = { is_available?: unknown }

/**
 * GET /user/balance 查询账户余额（不产生费用）。
 * 只取 is_available：金额涉及多币种与赠送额度，界面提示不需要展示具体数值。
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
  const { is_available: isAvailable } = body as BalanceResponse
  if (typeof isAvailable !== 'boolean') {
    throw new ApiError('protocol', '')
  }
  return { isAvailable }
}
