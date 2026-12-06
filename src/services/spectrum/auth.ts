import type { ProviderConfig } from './types.js'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '[::1]', '::1'])

/** 本机或内网地址：Ollama 这类自建服务通常不校验 Key */
const isLocal = (baseUrl: string): boolean => {
  try {
    const host = new URL(baseUrl).hostname
    return (
      LOCAL_HOSTS.has(host) ||
      host.startsWith('192.168.') ||
      host.startsWith('10.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    )
  } catch {
    return false
  }
}

/** 该提供商是否必须填 API Key；Ollama 与本机地址可留空 */
export const providerNeedsKey = (provider: Pick<ProviderConfig, 'presetId' | 'baseUrl'>): boolean =>
  provider.presetId !== 'ollama' && !isLocal(provider.baseUrl)

/** 只有填了 Key 才带鉴权头，避免把空凭据发给免鉴权的服务 */
export const bearerHeader = (apiKey: string): Record<string, string> =>
  apiKey.trim() ? { Authorization: `Bearer ${apiKey}` } : {}

export const anthropicHeader = (apiKey: string): Record<string, string> =>
  apiKey.trim()
    ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
    : { 'anthropic-version': '2023-06-01' }
