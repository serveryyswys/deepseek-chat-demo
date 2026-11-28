import { useEffect, useMemo, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import {
  needsTranslation,
  reasoningFragments,
  translateFragment,
} from '../../services/translation.js'
import { Markdown } from '../markdown/Markdown.js'
import styles from './ThinkingContent.module.css'

/**
 * 思考内容：可选地把已完成片段机器翻译为界面语言。
 * 先按界面语言判断语种（已是中文/英文就不翻译），再按请求上限分段翻译。
 * 翻译开关默认关闭；关闭时与原来的 Markdown 渲染完全一致。
 */
export const ThinkingContent = ({
  text,
  streaming,
  cacheKey,
}: {
  text: string
  streaming: boolean
  cacheKey: string
}) => {
  const t = useTranslate()
  const enabled = useSettings((state) => state.cotTranslationEnabled)
  const provider = useSettings((state) => state.cotProvider)
  const locale = useSettings((state) => state.locale)
  const [translations, setTranslations] = useState<Record<string, string>>({})
  const [failed, setFailed] = useState(false)
  const [showOriginal, setShowOriginal] = useState(false)
  const [retryKey, setRetryKey] = useState(0)
  const fragments = useMemo(() => reasoningFragments(text, streaming), [streaming, text])
  // 换翻译服务或界面语言后重新翻译，旧译文不混用
  const scope = `${provider}|${locale}`
  const keyOf = (source: string) => `${scope}|${source}`
  // 只翻译已结束、且判断为非界面语言的片段
  const pendingTexts = fragments
    .filter((fragment) => fragment.complete && needsTranslation(fragment.text, locale))
    .map((fragment) => fragment.text)
  const signature = pendingTexts.join('\u0000')

  // 逐块翻译未缓存的片段；内容变化或卸载时取消在途请求
  useEffect(() => {
    if (!enabled || !signature) {
      return
    }
    const controller = new AbortController()
    let cancelled = false
    setFailed(false)
    void (async () => {
      for (const source of signature.split('\u0000')) {
        if (translations[`${scope}|${source}`] !== undefined) {
          continue
        }
        try {
          const translated = await translateFragment(source, controller.signal)
          if (cancelled) {
            return
          }
          if (translated !== null) {
            setTranslations((current) => ({ ...current, [`${scope}|${source}`]: translated }))
          }
        } catch {
          if (!cancelled && !controller.signal.aborted) {
            setFailed(true)
          }
          return
        }
      }
    })()
    return () => {
      cancelled = true
      controller.abort()
    }
    // translations 只作快照读取，避免每次写入都重跑整个循环
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, retryKey, scope, signature])

  const hasTranslation = fragments.some(
    (fragment) => fragment.complete && translations[keyOf(fragment.text)] !== undefined
  )
  const useTranslation = enabled && hasTranslation && !showOriginal
  const content = useTranslation
    ? fragments
        .map(
          (fragment) =>
            (fragment.complete
              ? (translations[keyOf(fragment.text)] ?? fragment.text)
              : fragment.text) + fragment.suffix
        )
        .join('')
    : text

  return (
    <>
      <Markdown
        content={content}
        loading={streaming}
        cacheKey={useTranslation ? `${cacheKey}-translated` : cacheKey}
        disableLink
      />
      {enabled && (hasTranslation || failed) ? (
        <div className={styles.actions}>
          {hasTranslation ? (
            <button
              type="button"
              className={styles.action}
              onClick={() => setShowOriginal((value) => !value)}
            >
              {t(showOriginal ? 'cotShowTranslation' : 'cotShowOriginal')}
            </button>
          ) : null}
          {failed ? (
            <button
              type="button"
              className={styles.action}
              onClick={() => {
                setFailed(false)
                setRetryKey((value) => value + 1)
              }}
            >
              {t('cotRetry')}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  )
}
