import { create } from 'zustand'
import { fetchModelIds } from './api/models.js'
import type { ChatModel, EffortLevel } from './api/types.js'
import { CHAT_MODELS } from './settings.js'

/** 界面展示名：与 DS 官网的模型名一致，请求仍使用 API 的 id */
export const MODEL_NAMES: Record<ChatModel, string> = {
  'deepseek-flash': 'DeepSeek-V4.1-Flash',
  'deepseek-v4-pro': 'DeepSeek-V4-Pro',
}

/** 内置顺序：Flash 在前，与官网列表一致 */
export const MODEL_ORDER: readonly ChatModel[] = CHAT_MODELS

export const EFFORT_NAMES: Record<EffortLevel, string> = {
  off: 'Off',
  low: 'Low',
  high: 'High',
  max: 'Max',
}

/** 推理等级的档位顺序，滑条按它均分刻度 */
export const EFFORT_ORDER: readonly EffortLevel[] = ['off', 'low', 'high', 'max']

/** GET /models 返回的旧模型名映射到内置两项；不认识的 id 忽略 */
const MODEL_ALIASES: Record<string, ChatModel> = {
  'deepseek-flash': 'deepseek-flash',
  'deepseek-chat': 'deepseek-flash',
  'deepseek-v4-pro': 'deepseek-v4-pro',
  'deepseek-reasoner': 'deepseek-v4-pro',
}

export const modelName = (model: ChatModel): string => MODEL_NAMES[model]
export const effortName = (effort: EffortLevel): string => EFFORT_NAMES[effort]

/** 动态获取的模型列表：null 表示未获取（沿用内置两项） */
type ModelsState = {
  ids: ChatModel[] | null
  status: 'idle' | 'loading' | 'ok' | 'error'
  refresh: (apiKey: string) => Promise<ChatModel[] | null>
}

export const useModels = create<ModelsState>((set) => ({
  ids: null,
  status: 'idle',
  refresh: async (apiKey) => {
    set({ status: 'loading' })
    try {
      const ids = (await fetchModelIds(apiKey)).flatMap((id) => {
        const model = MODEL_ALIASES[id]
        return model ? [model] : []
      })
      const unique = [...new Set(ids)]
      set({ ids: unique.length > 0 ? unique : null, status: 'ok' })
      return unique.length > 0 ? unique : null
    } catch {
      set({ status: 'error' })
      return null
    }
  },
}))

/** 清掉动态结果，回到内置两项 */
export const resetModels = () => useModels.setState({ ids: null, status: 'idle' })

/** 当前可选的模型：动态模式取到结果时用结果，否则用内置两项 */
export const useAvailableModels = (): readonly ChatModel[] => {
  const ids = useModels((state) => state.ids)
  return ids ?? MODEL_ORDER
}
