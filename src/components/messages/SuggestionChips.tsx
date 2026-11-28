import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import { isDailyBudgetExhausted } from '../../services/budget.js'
import { clearDraft, setDraftText } from '../../services/chat/drafts.js'
import { useSuggestions } from '../../services/chat/suggestions.js'
import { sendMessage, useChatStore } from '../../services/chat/store.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import { showToast } from '../base/toastState.js'
import { ensureApiKey } from '../settings/settingsDialogState.js'
import styles from './SuggestionChips.module.css'

/**
 * 猜你想问：回答完成、开始生成问题后才显示三条骨架，拿到问题再换成按钮。
 * 回答仍在生成时不占位。点击追问会填入输入框并立即发送。
 */
export const SuggestionChips = ({
  sessionId,
  messageId,
}: {
  sessionId: string
  messageId: string
}) => {
  const t = useTranslate()
  const items = useSuggestions((state) => state.items[messageId])
  const loading = useSuggestions((state) => state.loading[messageId])
  if (!loading && (!items || items.length === 0)) {
    return null
  }
  if (loading) {
    return (
      <div className={styles.wrap} aria-hidden>
        <span className={styles.skeleton} />
        <span className={clsx(styles.skeleton, styles.skeletonNarrow)} />
        <span className={styles.skeleton} />
      </div>
    )
  }
  const ask = (question: string) => {
    if (useChatStore.getState().streaming[sessionId] || !ensureApiKey()) {
      return
    }
    if (isDailyBudgetExhausted()) {
      showToast(t('dailyLimitToast'))
      return
    }
    stopReadAloud()
    clearDraft(sessionId)
    setDraftText(sessionId, question)
    sendMessage(sessionId)
  }
  return (
    <div className={styles.wrap} role="list" aria-label={t('suggestionsLabel')}>
      {items?.map((question) => (
        <button
          key={question}
          type="button"
          role="listitem"
          className={styles.chip}
          onClick={() => ask(question)}
        >
          {question}
        </button>
      ))}
    </div>
  )
}
