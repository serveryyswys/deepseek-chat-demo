import type { ClientToolDefinition } from '../api/types.js'
import { queryBalance } from '../balance.js'

/** 模型可以主动查一次余额，再决定用卡片还是口头说明 */
export const BALANCE_TOOL: ClientToolDefinition = {
  name: 'query_balance',
  description:
    '查询当前模型提供商账户的余额与是否可用。用户问到余额、还能用多久、要不要充值，或需要说明配额时调用。',
  input_schema: {
    type: 'object',
    properties: {},
    required: [],
  },
}

const formatAmount = (amount: number, currency?: string): string => {
  const value = Math.abs(amount) >= 1000 ? amount.toFixed(0) : amount.toFixed(2)
  return currency ? `${value} ${currency}` : value
}

export const runBalanceTool = async (signal: AbortSignal): Promise<string> => {
  const report = await queryBalance(signal)
  if (!report) {
    return '余额查询失败：当前没有可用的模型或 API Key。'
  }
  if (report.status === 'unsupported') {
    return `余额查询不可用：${report.label} 没有公开的余额接口。`
  }
  if (report.status === 'error') {
    return `余额查询失败：请求 ${report.label} 的余额接口出错，可能是网络问题或 Key 无效。`
  }
  const amount =
    report.amount === undefined ? '' : `，余额 ${formatAmount(report.amount, report.currency)}`
  const state = report.status === 'ok' ? '可用' : '不足，需要充值'
  return `余额查询结果：${report.label} ${state}${amount}。`
}
