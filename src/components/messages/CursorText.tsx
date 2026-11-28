import { memo, useEffect, useRef, useState } from 'react'
import type { CursorStep, InlineTool } from '../../services/chat/cursor.js'
import { nextRevealed, playScript, totalWork } from '../../services/chat/cursorPlay.js'
import type { Source } from '../../services/chat/view.js'
import { useSettings } from '../../services/settings.js'
import { Markdown } from '../markdown/Markdown.js'

/** 播放帧间隔：按速率播放时每个间隔推进 cps × TICK_MS / 1000 个单位 */
const TICK_MS = 33

/**
 * AI 光标的正文：整篇正文都由同一个计数播出，
 * 输出、光标移动、退格与覆盖共用一条时间线，模型写多快都不会和动画脱节。
 * 首次挂载直接对齐已生成的内容，历史消息与重新加载不重播。
 */
export const CursorText = memo(function CursorText({
  messageId,
  steps,
  tools,
  streaming,
  sources,
  className,
  onPlayingChange,
}: {
  messageId: string
  steps: CursorStep[]
  tools: InlineTool[]
  streaming: boolean
  sources?: Source[]
  className?: string
  /** 动画是否还在播放，用于让底栏、猜你想问等收尾界面等动画播完 */
  onPlayingChange?: (playing: boolean) => void
}) {
  const outputSpeed = useSettings((state) => state.outputSpeed)
  const stepsRef = useRef(steps)
  stepsRef.current = steps
  const streamingRef = useRef(streaming)
  streamingRef.current = streaming
  const speedRef = useRef(outputSpeed)
  speedRef.current = outputSpeed
  const [revealed, setRevealed] = useState(() => totalWork(steps))
  const revealedRef = useRef(revealed)

  useEffect(() => {
    let timer = 0
    const tick = () => {
      const list = stepsRef.current
      const total = totalWork(list)
      const cps = speedRef.current
      // 指定了速率时所有动作同一速度；跟随模型时只给编辑动作留时间
      const perTick = cps > 0 ? Math.max(1, Math.round((cps * TICK_MS) / 1000)) : 0
      const next = Math.min(total, nextRevealed(list, revealedRef.current, perTick))
      if (next <= revealedRef.current) {
        // 追平后等模型继续输出；输出结束就停掉计时器，动画不会重播
        if (!streamingRef.current) {
          window.clearInterval(timer)
          timer = 0
        }
        return
      }
      revealedRef.current = next
      setRevealed(next)
    }
    timer = window.setInterval(tick, TICK_MS)
    return () => window.clearInterval(timer)
  }, [streaming, steps.length])

  const played = playScript(steps, revealed)
  const playing = !played.done
  useEffect(() => {
    onPlayingChange?.(playing)
  }, [playing, onPlayingChange])
  // 还在输出或动画没播完时显示光标
  const active = streaming || playing
  return (
    <Markdown
      className={className}
      content={played.text}
      // 输出过程中按渲染耗时节流，避免长文反复解析
      loading={streaming}
      cacheKey={messageId}
      disableLink={false}
      sources={sources}
      cursor={active ? played.caret : undefined}
      tools={tools}
    />
  )
})
