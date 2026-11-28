import clsx from 'clsx'
import Prism from 'prismjs'
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { getFileExt } from '../../services/attachments.js'
import { getHighlightLang, loadHighlight } from '../../services/markdown/highlight.js'
import { IconCloseOutline16 } from '../base/icons.js'
import { IconButton } from '../base/IconButton.js'
import { useTextPreview } from './textPreviewState.js'
import styles from './TextPreviewPanel.module.css'

/** 与官网一致的默认宽度、最小宽度与上限（54vw - 4rem） */
const DEFAULT_WIDTH = 457
const MIN_WIDTH = 320
const WIDTH_KEY = 'chat-demo:preview-width'
/** 超过这个长度不做高亮，避免整段源码把页面卡住 */
const HIGHLIGHT_LIMIT = 200_000

const maxWidth = () =>
  Math.max(MIN_WIDTH, Math.min(window.innerWidth * 0.54 - 64, window.innerWidth - 120))

const readWidth = () => {
  const saved = Number(window.localStorage.getItem(WIDTH_KEY))
  return Number.isFinite(saved) && saved >= MIN_WIDTH ? Math.min(saved, maxWidth()) : DEFAULT_WIDTH
}

const clampWidth = (value: number) => Math.min(Math.max(value, MIN_WIDTH), maxWidth())

/** 文本文件预览：右侧可拖动调宽的面板，代码文件按语言高亮 */
export const TextPreviewPanel = () => {
  const t = useTranslate()
  const preview = useTextPreview((state) => state.preview)
  const close = useTextPreview((state) => state.close)
  const [width, setWidth] = useState(readWidth)
  const panelRef = useRef<HTMLElement>(null)
  const dragRef = useRef<{ startX: number; startWidth: number; width: number } | null>(null)
  const text = preview?.text ?? ''
  const lang = preview ? getHighlightLang(getFileExt(preview.name)) : null
  const [html, setHtml] = useState<string | null>(null)

  // 窗口变窄时把面板收回可视范围
  useEffect(() => {
    const onResize = () => setWidth((value) => clampWidth(value))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // 代码文件按扩展名懒加载 Prism 语言包后高亮，其余按纯文本展示
  useEffect(() => {
    setHtml(null)
    if (!lang || text.length > HIGHLIGHT_LIMIT) {
      return
    }
    let active = true
    void loadHighlight(lang)
      .then(() => {
        if (active) {
          setHtml(Prism.highlight(text, Prism.languages[lang], lang))
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [lang, text])

  if (!preview) {
    return null
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { startX: event.clientX, startWidth: width, width }
  }

  // 拖动时直接改样式，避免每帧重渲染整段预览内容
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    const panel = panelRef.current
    if (!drag || !panel) {
      return
    }
    const next = clampWidth(drag.startWidth - (event.clientX - drag.startX))
    drag.width = next
    panel.style.width = `${next}px`
    panel.style.maxWidth = `${next}px`
  }

  const onPointerUp = () => {
    const drag = dragRef.current
    if (!drag) {
      return
    }
    dragRef.current = null
    setWidth(drag.width)
    window.localStorage.setItem(WIDTH_KEY, String(drag.width))
  }

  return (
    <aside
      ref={panelRef}
      className={styles.panel}
      style={{ width: `${width}px`, maxWidth: `${width}px` }}
      aria-label={preview.name}
    >
      <div
        className={styles.resize}
        role="separator"
        aria-orientation="vertical"
        aria-label={t('previewResizeHandle')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => setWidth(DEFAULT_WIDTH)}
      />
      <div className={styles.header}>
        <div className={styles.title}>{preview.name}</div>
        <IconButton
          icon={<IconCloseOutline16 />}
          aria-label={t('close')}
          tooltip={t('close')}
          tooltipPlacement="bottom"
          onClick={close}
        />
      </div>
      <div className={styles.body}>
        {html !== null ? (
          <div className={clsx('md-code-block', styles.code)}>
            <pre dangerouslySetInnerHTML={{ __html: html }} />
          </div>
        ) : (
          <pre className={styles.text}>{text}</pre>
        )}
      </div>
    </aside>
  )
}
