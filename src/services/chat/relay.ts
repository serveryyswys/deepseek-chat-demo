/**
 * 网页中转：纯前端站点在国内读不了跨域网页，正文读取与本地搜索都经它转发。
 * 默认用同一个 Cloudflare Worker，可在这里或设置里换成自己的地址。
 */
export const DEFAULT_RELAY = 'https://apifetch.xclcs.top'

const RELAY_KEY = 'chat-demo:web-relay'

const normalize = (value: string): string => value.trim().replace(/\s+/g, '').replace(/\/+$/, '')

/** 当前中转地址；空串表示不用中转，只走同源与内置阅读器 */
export const readRelay = (): string => {
  try {
    const saved = localStorage.getItem(RELAY_KEY)
    // 没存过用默认地址；主动清空视为关闭
    if (saved === null) {
      return DEFAULT_RELAY
    }
    return normalize(saved)
  } catch {
    return DEFAULT_RELAY
  }
}

export const writeRelay = (value: string): void => {
  try {
    const next = normalize(value)
    if (next === DEFAULT_RELAY) {
      localStorage.removeItem(RELAY_KEY)
      return
    }
    localStorage.setItem(RELAY_KEY, next)
  } catch {
    // 存储不可用时本次会话内不生效
  }
}

/** 拼接中转请求地址；未配置中转时返回空串 */
export const relayUrl = (params: Record<string, string>): string => {
  const base = readRelay()
  if (!base) {
    return ''
  }
  const query = new URLSearchParams(params).toString()
  return `${base}${base.includes('?') ? '&' : '?'}${query}`
}
