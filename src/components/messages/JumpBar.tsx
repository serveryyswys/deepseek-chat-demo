import clsx from 'clsx'
import { memo, useEffect, useRef, useState, type RefObject } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { useSearchPanel } from '../search/searchPanelState.js'
import styles from './JumpBar.module.css'

export type JumpItem = { id: string; text: string; version?: string }

/** 判断消息是否已越过顶部视觉锚线，用于标记当前阅读位置 */
const ANCHOR_OFFSET = 90
/** 每行 30px，上下各 15px；超过 9 行后容器不再增高 */
const ITEM_HEIGHT = 30
const LIST_PADDING = 30
const MAX_HEIGHT = ITEM_HEIGHT * 9 + LIST_PADDING

/**
 * 右侧快捷跳转栏：只列出用户提问。
 * 短横线始终显示；悬停时卡片底色淡入、文字随之淡入，离开则淡出。
 */
export const JumpBar = memo(function JumpBar({
  items,
  scrollRef,
  onJump,
}: {
  items: JumpItem[]
  scrollRef: RefObject<HTMLDivElement>
  onJump: (id: string) => void
}) {
  const t = useTranslate()
  const [activeId, setActiveId] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const itemsRef = useRef(items)
  itemsRef.current = items
  const updateRef = useRef<() => void>(() => 0)
  // 流式输出会不断产生新的 items 数组，只有内容真正变化时才重新计算当前项
  const signature = items.map((item) => `${item.id}:${item.text}`).join('\u0000')
  // 打开右侧搜索结果面板时让出空间
  const panelOpen = useSearchPanel((state) => state.entry !== null)

  useEffect(() => {
    const el = scrollRef.current
    if (!el) {
      return
    }
    const update = () => {
      const top = el.getBoundingClientRect().top
      let current: string | null = null
      for (const item of itemsRef.current) {
        const node = el.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(item.id)}"]`)
        if (node && node.getBoundingClientRect().top - top <= ANCHOR_OFFSET) {
          current = item.id
        }
      }
      setActiveId(current ?? itemsRef.current[0]?.id ?? null)
    }
    updateRef.current = update
    update()
    let frame = 0
    const onScroll = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(update)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('scroll', onScroll)
    }
  }, [scrollRef])

  useEffect(() => {
    updateRef.current()
  }, [signature])

  // 当前项始终留在可见范围内（收起时列表不响应鼠标滚动）
  useEffect(() => {
    const list = listRef.current
    if (!list) {
      return
    }
    const current = list.querySelector<HTMLElement>('[data-jump-active="true"]')
    if (!current) {
      return
    }
    const top = current.offsetTop
    const bottom = top + current.offsetHeight
    if (top < list.scrollTop) {
      list.scrollTop = top
    } else if (bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = bottom - list.clientHeight
    }
  }, [activeId, expanded])

  if (panelOpen || items.length < 2) {
    return null
  }

  return (
    <div
      className={styles.wrap}
      style={{ height: Math.min(items.length * ITEM_HEIGHT + LIST_PADDING, MAX_HEIGHT) }}
      onMouseEnter={() => setExpanded(true)}
    >
      <div className={styles.capsule} />
      <div
        className={clsx(styles.card, expanded && styles.open)}
        onMouseLeave={() => setExpanded(false)}
      >
        <div ref={listRef} className={styles.list}>
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              className={clsx(styles.item, item.id === activeId && styles.current)}
              data-jump-active={item.id === activeId ? 'true' : undefined}
              title={item.text || t('jumpBarImageMessage')}
              aria-label={item.text || t('jumpBarImageMessage')}
              onClick={() => {
                setActiveId(item.id)
                onJump(item.id)
              }}
            >
              {item.version ? <span className={styles.version}>{item.version}</span> : null}
              <span className={styles.text}>{item.text || t('jumpBarImageMessage')}</span>
              <span className={styles.dash} />
            </button>
          ))}
        </div>
      </div>
    </div>
  )
})
