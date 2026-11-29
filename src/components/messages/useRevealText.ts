import { useEffect, useRef, useState } from 'react'

/** 展示速度的推进间隔 */
const TICK_MS = 33
/** 超过这个长度不再限制速度，避免长文反复解析 */
const MAX_REVEAL = 6000

/**
 * 按设定速率揭示流式正文：模型生成得再快，界面也按每秒 cps 个字符增长。
 * 流式结束后立即补全，历史消息与重新加载的会话都直接显示全文。
 */
export const useRevealText = (
  text: string,
  streaming: boolean,
  cps: number
): { text: string; typing: boolean } => {
  const [count, setCount] = useState(text.length)
  const lengthRef = useRef(text.length)
  lengthRef.current = text.length
  const enabled = streaming && cps > 0 && text.length <= MAX_REVEAL

  useEffect(() => {
    if (!enabled) {
      setCount(lengthRef.current)
      return
    }
    const step = Math.max(1, Math.round((cps * TICK_MS) / 1000))
    const timer = window.setInterval(() => {
      setCount((value) => {
        const next = Math.min(lengthRef.current, value + step)
        return next === value ? value : next
      })
    }, TICK_MS)
    return () => window.clearInterval(timer)
  }, [enabled, cps])

  // 切回页面时直接对齐当前正文：后台期间计时器被节流，回来不该再慢慢追字
  useEffect(() => {
    const align = () => {
      if (document.visibilityState === 'visible') {
        setCount(lengthRef.current)
      }
    }
    document.addEventListener('visibilitychange', align)
    window.addEventListener('focus', align)
    return () => {
      document.removeEventListener('visibilitychange', align)
      window.removeEventListener('focus', align)
    }
  }, [])

  const typing = enabled && count < text.length
  return { text: typing ? text.slice(0, count) : text, typing }
}
