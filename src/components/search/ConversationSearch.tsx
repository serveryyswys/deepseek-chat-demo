import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import { selectSession } from '../../services/chat/store.js'
import {
  invalidateSearchCache,
  searchConversations,
  type ConversationSearchResult,
} from '../../services/chat/search.js'
import { IconChatBubbleOutline16, IconCloseOutline16, IconSearchOutline16 } from '../base/icons.js'
import { requestMessageScroll } from '../messages/scrollTarget.js'
import {
  closeConversationSearch,
  openConversationSearch,
  useConversationSearch,
} from './conversationSearchState.js'
import styles from './ConversationSearch.module.css'

/** 输入停顿后再发起搜索，避免每个按键都查一次 */
const SEARCH_DEBOUNCE = 180

const formatDate = (time: number, locale: string) => {
  const date = new Date(time)
  return locale === 'zh-CN'
    ? `${date.getMonth() + 1}月${date.getDate()}日`
    : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/** 用 <mark> 标出关键词；大小写不敏感 */
const highlight = (text: string, keyword: string) => {
  const needle = keyword.trim().toLowerCase()
  if (!needle) {
    return text
  }
  const lower = text.toLowerCase()
  const parts: ReactNode[] = []
  let cursor = 0
  let index = lower.indexOf(needle)
  let key = 0
  while (index >= 0) {
    if (index > cursor) {
      parts.push(text.slice(cursor, index))
    }
    parts.push(
      <mark key={key++} className={styles.mark}>
        {text.slice(index, index + needle.length)}
      </mark>
    )
    cursor = index + needle.length
    index = lower.indexOf(needle, cursor)
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor))
  }
  return parts
}

/** 会话搜索：按会话标题与提问、回答正文检索，点击结果跳到对应消息 */
export const ConversationSearch = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const open = useConversationSearch()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<ConversationSearchResult[]>([])
  const [searching, setSearching] = useState(false)
  const [failed, setFailed] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) {
      return
    }
    setQuery('')
    setResults([])
    setFailed(false)
    setSearching(false)
    invalidateSearchCache()
    const frame = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [open])

  // 搜索请求异步执行：输入停顿后发起，旧请求在输入变化或关闭面板时取消
  useEffect(() => {
    if (!open) {
      return
    }
    const keyword = query.trim()
    if (!keyword) {
      setResults([])
      setSearching(false)
      setFailed(false)
      return
    }
    const controller = new AbortController()
    setSearching(true)
    const timer = setTimeout(() => {
      void searchConversations(keyword, controller.signal)
        .then((records) => {
          if (!controller.signal.aborted) {
            setResults(records)
            setSearching(false)
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setResults([])
            setSearching(false)
            setFailed(true)
          }
        })
    }, SEARCH_DEBOUNCE)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [open, query])

  useEffect(() => {
    if (!open) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeConversationSearch()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        openConversationSearch()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  if (!open) {
    return null
  }

  const go = (sessionId: string, messageId?: string) => {
    if (messageId) {
      requestMessageScroll(sessionId, messageId)
    }
    selectSession(sessionId)
    closeConversationSearch()
  }

  let content: ReactNode
  if (!query.trim()) {
    content = <div className={styles.state}>{t('searchConversationsEmpty')}</div>
  } else if (failed) {
    content = <div className={styles.state}>{t('searchConversationsFailed')}</div>
  } else if (searching && results.length === 0) {
    content = <div className={styles.state}>{t('searchConversationsSearching')}</div>
  } else if (results.length === 0) {
    content = <div className={styles.state}>{t('searchConversationsNoResult')}</div>
  } else {
    content = results.map((result) => (
      <div key={result.session.id} className={styles.result}>
        <button
          type="button"
          className={styles.session}
          onClick={() => go(result.session.id, result.hits[0]?.messageId)}
        >
          <span className={styles.sessionIcon}>
            <IconChatBubbleOutline16 />
          </span>
          <span className={styles.title}>
            {highlight(result.session.title || t('untitledChat'), query)}
          </span>
          <span className={styles.date}>
            {formatDate(result.session.activityAt ?? result.session.updatedAt, locale)}
          </span>
        </button>
        {result.hits.map((hit) => (
          <button
            key={hit.messageId}
            type="button"
            className={styles.hit}
            onClick={() => go(result.session.id, hit.messageId)}
          >
            <span className={styles.role}>
              {t(hit.role === 'user' ? 'searchHitUser' : 'searchHitAssistant')}
            </span>
            <span className={styles.snippet}>{highlight(hit.snippet, query)}</span>
          </button>
        ))}
      </div>
    ))
  }

  return createPortal(
    <div
      className={styles.overlay}
      onMouseDown={(event) => event.target === event.currentTarget && closeConversationSearch()}
    >
      <div
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-label={t('searchConversations')}
      >
        <div className={styles.header}>
          <span className={styles.searchIcon}>
            <IconSearchOutline16 />
          </span>
          <input
            ref={inputRef}
            className={styles.input}
            value={query}
            placeholder={t('searchConversationsPlaceholder')}
            aria-label={t('searchConversations')}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && results[0]) {
                const first = results[0]
                go(first.session.id, first.hits[0]?.messageId)
              }
            }}
          />
          <button
            type="button"
            className={styles.close}
            aria-label={t('close')}
            onClick={closeConversationSearch}
          >
            <IconCloseOutline16 />
          </button>
        </div>
        <div className={styles.results}>{content}</div>
      </div>
    </div>,
    document.body
  )
}
