import { clsx } from 'clsx'
import { GlobeLock, Search, SearchCheck, Sparkles, type LucideIcon } from 'lucide-react'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { setSearchMode, useSettings, type SearchMode } from '../../services/settings.js'
import chatStyles from './ChatInput.module.css'

type ModeOption = {
  value: SearchMode
  label: TranslationKey
  hint: TranslationKey
  /** 每个模式一个图标：按钮折叠成只剩图标时也能认出当前模式 */
  icon: LucideIcon
}

/** 点击循环的顺序：关闭 → 智能 → 标准 → 严格 → 关闭 */
const MODES: ModeOption[] = [
  { value: 'off', label: 'searchModeOff', hint: 'searchModeOffHint', icon: GlobeLock },
  { value: 'smart', label: 'searchModeSmart', hint: 'searchModeSmartHint', icon: Sparkles },
  { value: 'standard', label: 'searchModeStandard', hint: 'searchModeStandardHint', icon: Search },
  { value: 'strict', label: 'searchModeStrict', hint: 'searchModeStrictHint', icon: SearchCheck },
]

/**
 * 「更好的联网搜索」扩展下的搜索按钮：单击依次切换关闭 / 智能 / 标准 / 严格，
 * 按钮文字即当前模式，不弹出浮层。扩展关闭时由调用方继续使用原来的开关按钮。
 */
export const SearchModeButton = () => {
  const t = useTranslate()
  const mode = useSettings((state) => state.searchMode)
  const index = MODES.findIndex((item) => item.value === mode)
  const current = MODES[Math.max(0, index)]
  const next = MODES[(Math.max(0, index) + 1) % MODES.length]
  const Icon = current.icon
  return (
    <button
      type="button"
      className={clsx(chatStyles.toggle, mode !== 'off' && chatStyles.selected)}
      aria-label={`${t('searchMode')}：${t(current.label)}`}
      title={`${t(current.label)} · ${t(current.hint)}`}
      onClick={() => setSearchMode(next.value)}
    >
      <Icon size={16} strokeWidth={1.8} aria-hidden />
      <span className={chatStyles.toggleLabel}>{t(current.label)}</span>
    </button>
  )
}
