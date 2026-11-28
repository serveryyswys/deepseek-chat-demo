import { API_ORIGIN, request } from './client.js'

/**
 * GET /models 读取当前 API Key 可用的模型 id（不产生费用）。
 * 只取 id，展示名由调用方按内置表映射。
 */
export const fetchModelIds = async (apiKey: string, signal?: AbortSignal): Promise<string[]> => {
  const response = await request(`${API_ORIGIN}/models`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
    signal,
  })
  const body: unknown = await response.json()
  const data = (body as { data?: unknown })?.data
  if (!Array.isArray(data)) {
    return []
  }
  return data.flatMap((item) => {
    const id = (item as { id?: unknown })?.id
    return typeof id === 'string' && id ? [id] : []
  })
}
