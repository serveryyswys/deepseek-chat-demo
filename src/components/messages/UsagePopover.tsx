import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { estimateUsage, type PricingBasis } from '../../services/budget.js'
import { estimateWithPricing } from '../../services/spectrum/pricing.js'
import { useSettings } from '../../services/settings.js'
import type { AssistantMessage } from '../../services/chat/types.js'
import { modelName } from '../../services/models.js'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import { IconButton } from '../base/IconButton.js'
import { IconDatabaseOutline16 } from '../base/icons.js'
import styles from './UsagePopover.module.css'

/** 模型用量模板命中的计价方式对应文案 */
const BASIS_KEYS: Record<PricingBasis, TranslationKey> = {
  flat: 'usageBasisFlat',
  window: 'usageBasisWindow',
  peak: 'usageBasisPeak',
  valley: 'usageBasisValley',
}

/** 与官网一致，按 1M 上下文估算占用比例 */
const CONTEXT_TOKENS = 1_000_000

const formatPrice = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2))
const formatAmount = (value: number) => value.toFixed(5)
const formatTokens = (value: number) => String(Math.round(value))

const UsageRow = ({
  label,
  hint,
  price,
  tokens,
  cost,
  usd = false,
}: {
  label: string
  hint?: string
  price: number
  tokens: number
  cost: number
  /** 模型自己的用量模板按美元计价时换一套文案 */
  usd?: boolean
}) => {
  const t = useTranslate()
  return (
    <div className={styles.row}>
      <div className={styles.kind}>
        <span>{label}</span>
        {hint ? <span className={styles.hint}>{hint}</span> : null}
      </div>
      <dl className={styles.detail}>
        <dt>{t('usagePrice')}</dt>
        <dd>{t(usd ? 'usagePriceValueUsd' : 'usagePriceValue', { price: formatPrice(price) })}</dd>
        <dt>{t('usageTokens')}</dt>
        <dd>{t('usageTokensValue', { count: formatTokens(tokens) })}</dd>
        <dt>{t('usageAmount')}</dt>
        <dd>
          {t(usd ? 'usageAmountValueUsd' : 'usageAmountValue', { amount: formatAmount(cost) })}
        </dd>
      </dl>
    </div>
  )
}

/** 本轮消耗：回答下方的数据库按钮，点开显示本轮 token、单价、金额与上下文占用 */
export const UsagePopover = ({ message }: { message: AssistantMessage }) => {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const { anchorRef, floatingRef, position } = useAnchoredPosition<HTMLSpanElement, HTMLDivElement>(
    open,
    { align: 'end', offset: 6 }
  )
  useDismiss(open, [anchorRef, floatingRef], () => setOpen(false))
  const spectrumOn = useSettings((state) => state.spectrumEnabled)
  if (!message.usage) {
    return null
  }
  const model = message.model ?? 'deepseek-flash'
  // 模型谱里选的模型按真实名字展示，内置模型继续用界面名
  const label = message.modelLabel ?? modelName(model)
  // 模型谱关闭时一律按内置人民币价表算，不看消息里留下的用量模板
  const pricing = spectrumOn && message.modelPricing?.enabled ? message.modelPricing : null
  const estimate = pricing
    ? estimateWithPricing(message.usage, pricing, message.createdAt)
    : estimateUsage(message.usage, model)
  const usd = pricing?.currency === 'USD'
  const contextTokens =
    message.modelContext && message.modelContext > 0 ? message.modelContext : CONTEXT_TOKENS
  const percent = Math.min(100, Math.round((estimate.input.tokens / contextTokens) * 100))
  return (
    <>
      <span ref={anchorRef} className={styles.anchor}>
        <IconButton
          icon={<IconDatabaseOutline16 />}
          tooltip={t('usageTitle')}
          tooltipPlacement="bottom"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        />
      </span>
      {open
        ? createPortal(
            <div
              ref={floatingRef}
              className={styles.panel}
              style={position ?? undefined}
              role="region"
              aria-label={t('usageTitle')}
            >
              <div className={styles.header}>
                <span className={styles.title}>
                  <IconDatabaseOutline16 />
                  {t('usageTitle')}
                </span>
                <strong className={styles.total}>
                  {t(usd ? 'usageAmountValueUsd' : 'usageAmountValue', {
                    amount: formatAmount(estimate.total),
                  })}
                </strong>
              </div>
              <div className={styles.mode}>
                {pricing && estimate.basis
                  ? t(BASIS_KEYS[estimate.basis])
                  : t(estimate.peak ? 'usagePeak' : 'usageOffPeak')}{' '}
                · {label}
              </div>
              <div className={styles.body}>
                <UsageRow
                  label={t('usageInput')}
                  hint={
                    estimate.input.cachedTokens > 0
                      ? t('usageCacheHit', { count: formatTokens(estimate.input.cachedTokens) })
                      : t('usageCacheMiss')
                  }
                  price={estimate.input.price}
                  tokens={estimate.input.tokens}
                  cost={estimate.input.cost}
                  usd={usd}
                />
                <UsageRow
                  label={t('usageOutput')}
                  price={estimate.output.price}
                  tokens={estimate.output.tokens}
                  cost={estimate.output.cost}
                  usd={usd}
                />
              </div>
              <div className={styles.footer}>
                <svg className={styles.progress} width={14} height={14} viewBox="0 0 14 14">
                  <circle
                    cx={7}
                    cy={7}
                    r={5.5}
                    fill="none"
                    stroke="var(--dsw-alias-border-l3)"
                    strokeWidth={1.5}
                  />
                  <circle
                    cx={7}
                    cy={7}
                    r={5.5}
                    fill="none"
                    stroke="var(--dsw-alias-brand-primary)"
                    strokeWidth={1.5}
                    strokeDasharray={`${(percent / 100) * 34.56} 34.56`}
                    transform="rotate(-90 7 7)"
                  />
                </svg>
                <span>{t('usageContext', { percent })}</span>
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  )
}
