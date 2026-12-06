import { useTranslate } from '../../i18n/index.js'
import { useBalance } from '../../services/balance.js'
import { formatRecoveryTime, nextRecoveryAt, useDailyLimitReached } from '../../services/budget.js'
import { IconInfoCircleOutline16 } from '../base/icons.js'
import styles from './BalanceBanner.module.css'

const Notice = ({ text }: { text: string }) => (
  <div className={styles.banner} role="status">
    <span className={styles.content}>
      <span className={styles.icon} aria-hidden>
        <IconInfoCircleOutline16 />
      </span>
      <span>{text}</span>
    </span>
  </div>
)

/** 输入框上方提示条：余额不足优先，其次是当日防沉迷额度用完 */
export const InputNotice = () => {
  const t = useTranslate()
  const balanceInsufficient = useBalance((state) => state.status === 'insufficient')
  const balanceLabel = useBalance((state) => state.label)
  const dayLimited = useDailyLimitReached()
  if (balanceInsufficient) {
    return (
      <Notice
        text={
          balanceLabel
            ? t('balanceInsufficientBannerFor', { name: balanceLabel })
            : t('balanceInsufficientBanner')
        }
      />
    )
  }
  if (dayLimited) {
    return <Notice text={t('dailyLimitBanner', { time: formatRecoveryTime(nextRecoveryAt()) })} />
  }
  return null
}
