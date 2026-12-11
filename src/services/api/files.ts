/** Files API 相关请求必须声明的 beta 头（DeepSeek / Anthropic 兼容接口） */
export const FILES_BETA = 'files-api-2025-04-14'

/** 请求里是否引用了 file_id：图片与文档也可能嵌在工具结果的 content 里 */
export const carriesFile = (value: unknown): boolean => {
  if (Array.isArray(value)) {
    return value.some(carriesFile)
  }
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const entry = value as { type?: unknown; content?: unknown }
  if (entry.type === 'image' || entry.type === 'document') {
    return true
  }
  return carriesFile(entry.content)
}
