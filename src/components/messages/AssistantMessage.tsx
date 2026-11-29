import { useTranslate } from '../../i18n/index.js'
import clsx from 'clsx'
import { memo, useState } from 'react'
import { IconBranchOutline16, IconRefreshOutline16, IconWarningOutline16 } from '../base/icons.js'
import { describeReply } from '../../services/chat/describe.js'
import { canContinueReply } from '../../services/chat/reply.js'
import { continueReply, forkSession, regenerateReply } from '../../services/chat/store.js'
import { isRegenerateLimitReached, tryStartRequest } from '../../services/chat/limits.js'
import { isDailyBudgetExhausted } from '../../services/budget.js'
import { showToast } from '../base/toastState.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import type {
  AssistantMessage as AssistantMessageType,
  FileAttachment,
} from '../../services/chat/types.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { useSettings } from '../../services/settings.js'
import { IconButton } from '../base/IconButton.js'
import { Button } from '../base/Button.js'
import { Markdown } from '../markdown/Markdown.js'
import { SiteThumbnails } from '../search/SiteLogo.js'
import { toggleSearchPanel, useSearchPanel } from '../search/searchPanelState.js'
import { ReadAloudButton } from './ReadAloudButton.js'
import { CursorText } from './CursorText.js'
import { useRevealText } from './useRevealText.js'
import { CopyButton } from './CopyButton.js'
import { UsagePopover } from './UsagePopover.js'
import { SuggestionChips } from './SuggestionChips.js'
import { ReplyArea } from './ReplyArea.js'
import { useReplyView } from './useReplyView.js'
import {
  BranchSwitcher,
  type MessageVersions,
  type SelectMessageVersion,
} from './BranchSwitcher.js'
import styles from './AssistantMessage.module.css'

const TOP_UP_URL = 'https://platform.deepseek.com/top_up'

export const AssistantMessage = memo(function AssistantMessage({
  sessionId,
  message,
  isLast,
  streaming,
  busy,
  versions,
  onSelectVersion,
  questionFiles,
}: {
  sessionId: string
  message: AssistantMessageType
  isLast: boolean
  streaming: boolean
  busy: boolean
  versions: MessageVersions
  onSelectVersion: SelectMessageVersion
  /** 对应提问的附件，用于读取阶段的状态行 */
  questionFiles?: FileAttachment[]
}) {
  const t = useTranslate()
  const view = useReplyView(message, streaming)
  const panelEntry = useSearchPanel((state) => state.entry)
  const notice = streaming ? null : describeReply(message)
  // 安全拒绝：已下发的思考与正文按协议丢弃，只显示模板答复。
  const refused = message.stopReason === 'refusal'
  const answer = refused ? null : view.answer
  const outputSpeed = useSettings((state) => state.outputSpeed)
  const forkEnabled = useSettings((state) => state.forkEnabled)
  // 光标动画是否还在播放：播完之前不展示底栏、猜你想问与搜索结果汇总
  const [cursorPlaying, setCursorPlaying] = useState(false)
  const settled = !streaming && !cursorPlaying
  // 正文按设定的输出速率揭示；重新加载或已完成的轮次直接显示全文
  const reveal = useRevealText(answer?.markdown ?? '', streaming, outputSpeed)
  const responseText = [answer?.text, notice?.presentation === 'response' ? notice.text : null]
    .filter(Boolean)
    .join('\n\n')
  const copyText = responseText || notice?.text
  const waiting = streaming && view.steps.length === 0 && !view.answer && !message.thinking
  // 带附件的等待期由回复区显示「正在查看文本」，不再显示三点
  const readingFiles = waiting && (questionFiles?.length ?? 0) > 0
  const summaryEntry = `${message.id}-summary`
  return (
    <div className={styles.message}>
      {refused ? null : (
        <ReplyArea
          message={message}
          view={view}
          streaming={streaming}
          hasResponse={!!responseText}
          questionFiles={questionFiles}
        />
      )}
      {message.fileExcerptPercent !== undefined && message.fileExcerptPercent < 100 ? (
        <div className={styles.fileNotice}>
          {t('fileExcerptNotice', { percent: message.fileExcerptPercent })}
        </div>
      ) : null}
      {view.cursor ? (
        // 光标模式：即使正文还没开始也要挂载，指令到达时才能接着同一个时间线播放
        answer || streaming ? (
          <CursorText
            messageId={message.id}
            steps={view.cursor.steps}
            tools={view.cursor.tools}
            streaming={streaming}
            sources={view.sources}
            className="ds-assistant-message-main-content"
            onPlayingChange={setCursorPlaying}
          />
        ) : null
      ) : answer ? (
        <Markdown
          className="ds-assistant-message-main-content"
          content={reveal.text}
          loading={streaming && !reveal.typing}
          cacheKey={message.id}
          disableLink={false}
          sources={view.sources}
        />
      ) : null}
      {waiting && !readingFiles ? (
        <div className={styles.waiting}>
          {[0, 1, 2].map((index) => (
            <span key={index} className={styles.waitingDot} />
          ))}
        </div>
      ) : null}
      {notice?.presentation === 'response' ? (
        <Markdown
          className="ds-assistant-message-main-content"
          content={notice.text}
          loading={false}
          cacheKey={`${message.id}-template`}
          disableLink={false}
        />
      ) : notice ? (
        <div className={styles.notice}>
          <IconWarningOutline16 />
          <span>
            {notice.text}
            {notice.action === 'apiKey' ? (
              <>
                {' '}
                <button
                  type="button"
                  className={styles.noticeAction}
                  onClick={() => openSettings('data')}
                >
                  {t('changeApiKey')}
                </button>
              </>
            ) : null}
            {notice.action === 'topUp' ? (
              <>
                {' '}
                <a
                  className={styles.noticeAction}
                  href={TOP_UP_URL}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t('topUp')}
                </a>
              </>
            ) : null}
          </span>
        </div>
      ) : null}
      {settled && !refused && view.searchResults.length > 0 ? (
        <div
          className={clsx(styles.summary, panelEntry === summaryEntry && styles.summaryActive)}
          onClick={() => toggleSearchPanel(summaryEntry, view.searchResults)}
        >
          <SiteThumbnails sources={view.searchResults} />
          <span>
            {t(
              view.searchResults.length === 1 ? 'messageSearchSummary' : 'messageSearchSummaries',
              { count: view.searchResults.length }
            )}
          </span>
        </div>
      ) : null}
      {settled && isLast ? <SuggestionChips sessionId={sessionId} messageId={message.id} /> : null}
      {settled && !refused && answer ? (
        <div className={styles.disclaimer}>{t('assistantDisclaimer')}</div>
      ) : null}
      {settled ? (
        <div className={styles.bottom}>
          <BranchSwitcher versions={versions} disabled={busy} onSelect={onSelectVersion} />
          <div className={clsx(styles.actions, isLast && styles.alwaysShow)}>
            {copyText ? <CopyButton text={copyText} /> : null}
            {responseText && !refused ? (
              <ReadAloudButton messageId={message.id} text={responseText} />
            ) : null}
            <IconButton
              icon={<IconRefreshOutline16 />}
              tooltip={t('regenerate')}
              tooltipPlacement="bottom"
              disabled={busy || refused}
              onClick={() => {
                // 次数限制按分支版本数判断，与官网 regenerate_quota 一致
                if (isRegenerateLimitReached(versions.ids.length)) {
                  showToast(t('regenerateQuotaExceededToast'))
                  return
                }
                if (isDailyBudgetExhausted()) {
                  showToast(t('dailyLimitToast'))
                  return
                }
                if (!tryStartRequest()) {
                  showToast(t('operationTooFastToast'))
                  return
                }
                stopReadAloud()
                regenerateReply(sessionId, message.id)
              }}
            />
            {forkEnabled ? (
              <IconButton
                icon={<IconBranchOutline16 />}
                tooltip={t('forkInNewChat')}
                tooltipPlacement="bottom"
                disabled={busy}
                onClick={() => {
                  stopReadAloud()
                  forkSession(sessionId, message.id)
                }}
              />
            ) : null}
            <UsagePopover message={message} />
          </div>
          {isLast && canContinueReply(message) ? (
            <Button
              variant="outlined"
              size="s"
              className={styles.continueButton}
              disabled={busy}
              onClick={() => {
                if (isDailyBudgetExhausted()) {
                  showToast(t('dailyLimitToast'))
                  return
                }
                stopReadAloud()
                continueReply(sessionId, message.id)
              }}
            >
              {t('continueGenerating')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
})
