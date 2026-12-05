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

export const modelName = (model: ChatModel): string => MODEL_NAMES[model]
export const effortName = (effort: EffortLevel): string => EFFORT_NAMES[effort]
