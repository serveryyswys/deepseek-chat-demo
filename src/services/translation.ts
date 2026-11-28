import type { CotProvider, Locale } from './settings.js'
import { useSettings } from './settings.js'

/**
 * 思考过程翻译：移植 dsh-experimental-translator 的匿名翻译协议与
 * dsh-experimental-client-ui-cot-translation 的分段策略
 * （见 references/cot-translation）。
 * 两个端点都允许跨域，请求不带凭据、不跟随重定向，失败时由调用方保留原文。
 */
const GOOGLE_ENDPOINT = 'https://translate.googleapis.com/translate_a/single'
const BING_ENDPOINT = 'https://edge.microsoft.com/translate/translatetext'
const TIMEOUT_MS = 20_000
/** 单次请求的字符上限：段落超过它时按空白切块，与插件一致 */
export const MAX_FRAGMENT_CHARS = 1200

/** 同一段文字只翻译一次；按「服务 + 目标语言 + 原文」缓存 */
const cache = new Map<string, string>()

const HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/
const LATIN = /[A-Za-z]/

/**
 * 是否需要翻译：先看内容语种，已是界面语言就跳过，避免把中文翻成中文。
 * 中文界面要求汉字占非空白字符的 30% 以上；英文界面要求拉丁字母占 60% 以上且几乎没有汉字。
 */
export const needsTranslation = (text: string, locale: Locale): boolean => {
  const trimmed = text.trim()
  if (!trimmed) {
    return false
  }
  let han = 0
  let latin = 0
  let other = 0
  for (const char of trimmed) {
    if (/\s/.test(char)) {
      continue
    }
    if (HAN.test(char)) {
      han += 1
    } else if (LATIN.test(char)) {
      latin += 1
    } else {
      other += 1
    }
  }
  const total = han + latin + other
  if (total === 0) {
    return false
  }
  if (locale === 'zh-CN') {
    return han / total < 0.3
  }
  return latin / total < 0.6 || han / total > 0.05
}

export type TranslationFragment = {
  text: string
  /** 紧随其后的空白/换行，拼接时原样带回 */
  suffix: string
  /** 段落是否已经结束；流式中的最后一段不翻译 */
  complete: boolean
}

/**
 * 按空行拆段，段内再按空白切成不超过 maxChars 的块；
 * 流式时最后一段标记为未完成，保留原文。
 */
export const reasoningFragments = (
  text: string,
  running: boolean,
  maxChars = MAX_FRAGMENT_CHARS
): TranslationFragment[] => {
  const result: TranslationFragment[] = []
  const separator = /\r?\n(?:[\t ]*\r?\n)+/g
  let start = 0
  while (true) {
    const match = separator.exec(text)
    let remaining = text.slice(start, match?.index ?? text.length)
    while (remaining.length > maxChars) {
      let cut = maxChars
      // 不要从代理对中间切开
      if (/[\uD800-\uDBFF]/.test(remaining.charAt(cut - 1))) {
        cut -= 1
      }
      const whitespace = remaining.slice(0, cut).search(/\s+\S*$/)
      if (whitespace > 0) {
        cut = whitespace
      }
      const source = remaining.slice(0, cut)
      remaining = remaining.slice(cut)
      const suffix = remaining.match(/^\s+/)?.[0] ?? ''
      remaining = remaining.slice(suffix.length)
      result.push({ text: source, suffix, complete: true })
    }
    result.push({
      text: remaining,
      suffix: match?.[0] ?? '',
      complete: match !== null || !running,
    })
    if (match === null) {
      return result
    }
    start = match.index + match[0].length
  }
}

const targetFor = (provider: CotProvider, locale: Locale): string => {
  if (locale === 'zh-CN') {
    return provider === 'google' ? 'zh-CN' : 'zh-Hans'
  }
  return 'en'
}

const readGoogle = (payload: unknown): string => {
  const segments = Array.isArray(payload) ? payload[0] : null
  if (!Array.isArray(segments)) {
    throw new Error('invalid google translation response')
  }
  return segments
    .map((segment) => (Array.isArray(segment) && typeof segment[0] === 'string' ? segment[0] : ''))
    .join('')
}

const readBing = (payload: unknown): string => {
  const first = Array.isArray(payload) ? payload[0] : null
  const text = (first as { translations?: { text?: unknown }[] } | null)?.translations?.[0]?.text
  if (typeof text !== 'string') {
    throw new Error('invalid bing translation response')
  }
  return text
}

/** 合并外部取消与内部超时，避免请求悬挂 */
const request = async (url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> => {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS)
  const onAbort = () => controller.abort()
  if (signal?.aborted) {
    controller.abort()
  } else {
    signal?.addEventListener('abort', onAbort, { once: true })
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal, credentials: 'omit' })
  } finally {
    window.clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

const google = async (text: string, target: string, signal?: AbortSignal): Promise<string> => {
  const query = new URLSearchParams({ client: 'gtx', sl: 'auto', tl: target, dt: 't' })
  const response = await request(
    `${GOOGLE_ENDPOINT}?${query.toString()}`,
    {
      method: 'POST',
      body: new URLSearchParams({ q: text }).toString(),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      redirect: 'error',
    },
    signal
  )
  if (!response.ok) {
    throw new Error(`google translation failed (HTTP ${response.status})`)
  }
  return readGoogle(await response.json())
}

const bing = async (text: string, target: string, signal?: AbortSignal): Promise<string> => {
  const query = new URLSearchParams({ to: target, isEnterpriseClient: 'false' })
  const response = await request(
    `${BING_ENDPOINT}?${query.toString()}`,
    {
      method: 'POST',
      body: JSON.stringify([text]),
      headers: { 'content-type': 'application/json' },
      redirect: 'error',
    },
    signal
  )
  if (!response.ok) {
    throw new Error(`bing translation failed (HTTP ${response.status})`)
  }
  return readBing(await response.json())
}

const scopeFor = (provider: CotProvider, locale: Locale) =>
  `${provider}|${targetFor(provider, locale)}`

/**
 * 翻译一个片段。空片段、已是界面语言的片段、超过上限的片段返回 null，
 * 调用方保留原文；同一片段命中缓存时不再请求。
 */
export const translateFragment = async (
  text: string,
  signal?: AbortSignal
): Promise<string | null> => {
  const source = text.trim()
  const { cotProvider, locale } = useSettings.getState()
  if (!source || source.length > MAX_FRAGMENT_CHARS || !needsTranslation(source, locale)) {
    return null
  }
  const target = targetFor(cotProvider, locale)
  const key = `${scopeFor(cotProvider, locale)}|${source}`
  const cached = cache.get(key)
  if (cached !== undefined) {
    return cached
  }
  const translated =
    cotProvider === 'google'
      ? await google(source, target, signal)
      : await bing(source, target, signal)
  cache.set(key, translated)
  return translated
}
