/**
 * 网页中转：纯前端站点在国内读不了跨域网页，正文读取与本地搜索都经它转发。
 * 地址属于「本地抓取」这个搜索源，存在它的 baseUrl 里；没配就用默认 Worker。
 */
export const DEFAULT_RELAY = 'https://apifetch.xclcs.top'

const STORE_KEY = 'chat-demo:spectrum-search'

const normalize = (value: string): string => value.trim().replace(/\s+/g, '').replace(/\/+$/, '')

type StoredEntry = { provider?: string; baseUrl?: string }

/** 当前中转地址：取本地抓取源里填的地址，没填或没这个源时用默认值 */
export const readRelay = (): string => {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    if (!raw) {
      return DEFAULT_RELAY
    }
    const parsed = JSON.parse(raw) as { entries?: StoredEntry[] }
    const entry = parsed.entries?.find((item) => item?.provider === 'local')
    if (!entry) {
      return DEFAULT_RELAY
    }
    return normalize(entry.baseUrl ?? '') || DEFAULT_RELAY
  } catch {
    return DEFAULT_RELAY
  }
}

/** 拼接中转请求地址 */
export const relayUrl = (params: Record<string, string>): string => {
  const base = readRelay()
  const query = new URLSearchParams(params).toString()
  return `${base}${base.includes('?') ? '&' : '?'}${query}`
}
