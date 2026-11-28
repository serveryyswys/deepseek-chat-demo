import { create } from 'zustand'
import { streamMessage } from '../api/client.js'
import type { MessageUsage } from '../api/types.js'
import { addUsage, mergeUsage } from '../budget.js'
import { safetyCheckParam, useSettings } from '../settings.js'

/** 让模型只输出问题本身，方便逐行解析 */
const SUGGESTION_PROMPT =
  '你是对话助手。根据给出的对话，提出三个用户接下来最可能追问的问题。' +
  '每行一个问题，只输出问题本身，不要编号、不要解释、不要加引号，每个问题不超过 20 个字。'

const MAX_SUGGESTIONS = 3
const TIMEOUT_MS = 30_000

type SuggestionsState = {
  /** 按回答 id 缓存，避免同一条回答重复请求 */
  items: Record<string, string[]>
  loading: Record<string, boolean>
}

export const useSuggestions = create<SuggestionsState>(() => ({ items: {}, loading: {} }))

/** 去掉编号、项目符号与空行，最多取三条 */
const parse = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.replace(/^[\s\-*•、)）\d.]+/, '').trim())
    .filter((line) => line.length > 0 && line.length <= 60)
    .slice(0, MAX_SUGGESTIONS)

/**
 * 回答完成后用最近几轮对话生成「猜你想问」。
 * 只发送调用方裁剪过的上下文；失败静默，不影响主回答。
 */
export const requestSuggestions = async (messageId: string, context: string): Promise<void> => {
  const state = useSuggestions.getState()
  if (state.items[messageId] || state.loading[messageId]) {
    return
  }
  const apiKey = useSettings.getState().apiKey
  if (!apiKey || !context.trim()) {
    return
  }
  useSuggestions.setState((current) => ({
    loading: { ...current.loading, [messageId]: true },
  }))
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS)
  const safety = safetyCheckParam()
  let usage: MessageUsage | null = null
  let text = ''
  try {
    const events = streamMessage(
      apiKey,
      {
        model: 'deepseek-flash',
        system: SUGGESTION_PROMPT,
        messages: [{ role: 'user', content: `对话记录：\n${context}\n\n请输出三个问题。` }],
        thinking: { type: 'disabled' },
        ...(safety ? { safety_check: safety } : {}),
      },
      controller.signal
    )
    for await (const event of events) {
      if (event.type === 'message_start' && event.message.usage) {
        usage = mergeUsage(usage, event.message.usage)
      } else if (event.type === 'message_delta') {
        if (event.usage) {
          usage = mergeUsage(usage, event.usage)
        }
      } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        text += event.delta.text
      }
    }
    const items = parse(text)
    if (items.length > 0) {
      useSuggestions.setState((current) => ({
        items: { ...current.items, [messageId]: items },
      }))
    }
    // 额外请求也计入当日消费，避免绕开防沉迷
    if (usage) {
      addUsage(usage, 'deepseek-flash')
    }
  } catch {
    // 生成失败时不展示任何内容
  } finally {
    window.clearTimeout(timer)
    useSuggestions.setState((current) => ({
      loading: { ...current.loading, [messageId]: false },
    }))
  }
}
