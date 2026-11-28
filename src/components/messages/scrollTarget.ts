/** 跨组件请求：切换到指定会话后滚动到某条消息（会话搜索、快捷跳转共用）。 */
let pending: { sessionId: string; messageId: string } | null = null
const listeners = new Set<() => void>()

export const requestMessageScroll = (sessionId: string, messageId: string) => {
  pending = { sessionId, messageId }
  for (const listener of listeners) {
    listener()
  }
}

/** 取出属于该会话的待滚动消息；只消费一次。 */
export const consumeMessageScroll = (sessionId: string) => {
  if (pending?.sessionId !== sessionId) {
    return null
  }
  const { messageId } = pending
  pending = null
  return messageId
}

/** 会话刚打开时若还要定位到某条消息，先不要自动吸底 */
export const hasPendingMessageScroll = (sessionId: string) => pending?.sessionId === sessionId

/** 消息列表挂载后订阅，处理「目标会话已打开」时的定位请求 */
export const subscribeMessageScroll = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
