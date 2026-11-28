import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { IconChevronDownOutline14 } from '../base/icons.js'
import {
  buildMessageVersions,
  getVisibleMessages,
  type MessageVersions,
} from '../../services/chat/branches.js'
import { selectMessageVersion } from '../../services/chat/store.js'
import type { Session } from '../../services/chat/types.js'
import { closeSearchPanel } from '../search/searchPanelState.js'
import { AssistantMessage } from './AssistantMessage.js'
import { JumpBar, type JumpItem } from './JumpBar.js'
import {
  consumeMessageScroll,
  hasPendingMessageScroll,
  subscribeMessageScroll,
} from './scrollTarget.js'
import { ScrollToBottomContext } from './scrollContext.js'
import { UserMessage } from './UserMessage.js'
import type { FileAttachment, Message } from '../../services/chat/types.js'

/**
 * 会话共用可重试的附件上传失败入口，覆盖当前提问与历史消息中的附件。
 * 点击后按失败的回答重新补传附件并请求。
 */
const getUploadRetryId = (messages: Message[], streaming: boolean) => {
  const last = messages.at(-1)
  return !streaming &&
    last?.role === 'assistant' &&
    last.status === 'error' &&
    last.error?.kind === 'upload' &&
    last.error.retryable
    ? last.id
    : null
}
import styles from './MessageList.module.css'

/** 距底部小于该值时视为在底部，流式内容增长时跟随 */
const STICKY_THRESHOLD = 40
const EMPTY_VERSIONS: MessageVersions = { ids: [], index: -1 }

export const MessageList = ({
  session,
  streaming,
  footer,
}: {
  session: Session
  streaming: boolean
  footer: React.ReactNode
}) => {
  const isMobile = useIsMobile()
  const t = useTranslate()
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const stickyRef = useRef(true)
  const scrollTopRef = useRef(0)
  const restoreScrollRef = useRef<{ messageId: string; top: number } | null>(null)
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [highlightId, setHighlightId] = useState<string | null>(null)
  // 是否停在底部；向上滚动后显示「回到底部」按钮
  const [atBottom, setAtBottom] = useState(true)
  const messages = useMemo(() => getVisibleMessages(session), [session])
  const [previousVersions, setPreviousVersions] = useState(() =>
    buildMessageVersions(session, new Map())
  )
  const versions = useMemo(
    () => buildMessageVersions(session, previousVersions),
    [session, previousVersions]
  )
  if (versions !== previousVersions) {
    setPreviousVersions(versions)
  }
  // 快捷跳转只列有文字的提问：纯图片消息跳过，被编辑/重写过的带上版本号
  const jumpItems = useMemo<JumpItem[]>(
    () =>
      messages
        .filter(
          (message): message is Extract<Message, { role: 'user' }> =>
            message.role === 'user' && message.content.trim() !== ''
        )
        .map((message) => {
          const version = versions.get(message.id)
          return {
            id: message.id,
            text: message.content.trim(),
            version:
              version && version.ids.length > 1
                ? `${version.index + 1}/${version.ids.length}`
                : undefined,
          }
        }),
    [messages, versions]
  )
  // 每条回答对应的提问附件：只有紧邻的提问才可能是它的输入
  const questionFiles = useMemo(() => {
    const map = new Map<string, FileAttachment[]>()
    for (let index = 1; index < messages.length; index += 1) {
      const previous = messages[index - 1]
      if (previous.role === 'user' && previous.files.length > 0) {
        map.set(messages[index].id, previous.files)
      }
    }
    return map
  }, [messages])
  const lastMessageId = messages.at(-1)?.id
  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (el && stickyRef.current) {
      el.scrollTop = el.scrollHeight
      scrollTopRef.current = el.scrollTop
    }
  }, [])

  /** 滚动到指定消息：留出顶部间距，并短暂高亮 */
  const revealMessage = useCallback((messageId: string) => {
    const el = scrollRef.current
    const target = el?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(messageId)}"]`)
    if (!el || !target) {
      return
    }
    stickyRef.current = false
    const offset = target.getBoundingClientRect().top - el.getBoundingClientRect().top
    el.scrollTo({ top: Math.max(0, el.scrollTop + offset - 16), behavior: 'smooth' })
    setHighlightId(messageId)
    clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = setTimeout(() => setHighlightId(null), 2000)
  }, [])

  useEffect(() => () => clearTimeout(highlightTimerRef.current), [])

  // 会话搜索点击某条消息后，等消息渲染完成再定位；目标会话已打开时同样生效
  useEffect(() => {
    let frame = 0
    const reveal = () => {
      const messageId = consumeMessageScroll(session.id)
      if (!messageId) {
        return
      }
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => revealMessage(messageId))
    }
    reveal()
    const unsubscribe = subscribeMessageScroll(reveal)
    return () => {
      unsubscribe()
      cancelAnimationFrame(frame)
    }
  }, [session.id, messages.length, revealMessage])

  // 内容、键盘和输入框高度变化时，继续遵循当前跟随状态。
  useLayoutEffect(() => {
    const content = contentRef.current
    const scroll = scrollRef.current
    if (!content || !scroll) {
      return
    }
    const observer = new ResizeObserver(scrollToBottom)
    observer.observe(content)
    observer.observe(scroll)
    return () => observer.disconnect()
  }, [isMobile, scrollToBottom])

  // 切换版本后将选择器留在原位置，避免回答长短变化导致操作区跳出视口。
  useLayoutEffect(() => {
    const anchor = restoreScrollRef.current
    const scroll = scrollRef.current
    if (anchor && scroll) {
      const switcher = scroll.querySelector<HTMLElement>(
        `[data-message-version="${CSS.escape(anchor.messageId)}"]`
      )
      if (switcher) {
        scroll.scrollTop += switcher.getBoundingClientRect().top - anchor.top
      }
      restoreScrollRef.current = null
      return
    }
    // 从搜索跳转进来时要停在命中的消息上，先不要吸底
    if (hasPendingMessageScroll(session.id)) {
      stickyRef.current = false
      return
    }
    stickyRef.current = true
    scrollToBottom()
  }, [session.id, lastMessageId, scrollToBottom])

  useEffect(closeSearchPanel, [session.id, lastMessageId])

  const selectVersion = useCallback(
    (messageId: string, anchorTop: number) => {
      if (streaming) {
        return
      }
      restoreScrollRef.current = { messageId, top: anchorTop }
      stickyRef.current = false
      closeSearchPanel()
      selectMessageVersion(session.id, messageId)
    },
    [session.id, streaming]
  )

  // 跨移动端断点时切换滚动层，并保持输入框及当前阅读位置。
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) {
      return
    }
    if (stickyRef.current) {
      scrollToBottom()
    } else {
      el.scrollTop = scrollTopRef.current
    }
    const onScroll = () => {
      const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICKY_THRESHOLD
      // 仅在用户向上滚动时停止跟随底部，布局或内容增高时保持跟随状态。
      if (nearBottom) {
        stickyRef.current = true
      } else if (el.scrollTop < scrollTopRef.current) {
        stickyRef.current = false
      }
      scrollTopRef.current = el.scrollTop
      setAtBottom((previous) => (previous === nearBottom ? previous : nearBottom))
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [isMobile, scrollToBottom])

  const lastIndex = messages.length - 1
  const uploadRetryId = getUploadRetryId(messages, streaming)
  return (
    <ScrollToBottomContext.Provider value={scrollToBottom}>
      <div ref={isMobile ? undefined : scrollRef} className={styles.container}>
        <div ref={isMobile ? scrollRef : undefined} className={styles.scroll}>
          <div ref={contentRef} className={styles.column}>
            {messages.map((message, index) => (
              <div
                key={message.id}
                data-message-id={message.id}
                className={clsx(styles.anchor, highlightId === message.id && styles.highlight)}
              >
                {message.role === 'user' ? (
                  <UserMessage
                    sessionId={session.id}
                    message={message}
                    retryUploadId={uploadRetryId}
                    isFirst={index === 0}
                    isLast={index === lastIndex || index === lastIndex - 1}
                    busy={streaming}
                    versions={versions.get(message.id) ?? EMPTY_VERSIONS}
                    onSelectVersion={selectVersion}
                  />
                ) : (
                  <AssistantMessage
                    sessionId={session.id}
                    message={message}
                    isLast={index === lastIndex}
                    streaming={streaming && index === lastIndex}
                    busy={streaming}
                    versions={versions.get(message.id) ?? EMPTY_VERSIONS}
                    onSelectVersion={selectVersion}
                    questionFiles={questionFiles.get(message.id)}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
        {footer}
        {!atBottom ? (
          <button
            type="button"
            className={styles.scrollToBottom}
            aria-label={t('scrollToBottom')}
            title={t('scrollToBottom')}
            onClick={() => {
              const el = scrollRef.current
              stickyRef.current = true
              if (el) {
                // 直达最后一条，不做动画
                el.scrollTop = el.scrollHeight
              }
              setAtBottom(true)
            }}
          >
            <IconChevronDownOutline14 />
          </button>
        ) : null}
        {isMobile ? null : (
          <JumpBar items={jumpItems} scrollRef={scrollRef} onJump={revealMessage} />
        )}
      </div>
    </ScrollToBottomContext.Provider>
  )
}
