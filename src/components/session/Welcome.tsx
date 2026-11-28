import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { useBalance } from '../../services/balance.js'
import { useDailyLimitReached } from '../../services/budget.js'
import { ChatInput } from '../chatInput/ChatInput.js'
import { MobileHeader } from './MobileHeader.js'
import { BALANCE_EXHAUSTED_ILLUSTRATION } from './balanceIllustration.js'
import styles from './Welcome.module.css'

/** 新对话：问候语 + 输入框。桌面端居中；移动端输入框吸底 */
export const Welcome = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  // 余额不足优先，其次是防沉迷额度用完；两种都换成插画空态
  const insufficient = useBalance((state) => state.status === 'insufficient')
  const dayLimited = useDailyLimitReached()
  const greeting = insufficient
    ? 'balanceInsufficientGreeting'
    : dayLimited
      ? 'dailyLimitGreeting'
      : 'welcomeMessageChat250808'
  return (
    <div className={styles.container}>
      {isMobile ? <MobileHeader /> : null}
      <div className={styles.welcome}>
        <div className={styles.greeting}>
          {insufficient || dayLimited ? (
            <img
              className={styles.illustration}
              src={BALANCE_EXHAUSTED_ILLUSTRATION}
              alt=""
              width={48}
              height={48}
            />
          ) : null}
          {t(greeting)}
        </div>
        <ChatInput sessionId={null} />
        {isMobile ? <div className={styles.caveat}>{t('contentCaveat')}</div> : null}
      </div>
    </div>
  )
}
