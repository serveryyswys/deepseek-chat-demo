import { clsx } from 'clsx'
import { IconGlobeLanguageOutline14 } from '../base/icons.js'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { setSearchMode, useSettings, type SearchMode } from '../../services/settings.js'
import chatStyles from './ChatInput.module.css'

type ModeOption = { value: SearchMode; label: TranslationKey; hint: TranslationKey }

/** 点击循环的顺序：关闭 → 智能 → 标准 → 严格 → 关闭 */
const MODES: ModeOption[] = [
  { value: 'off', label: 'searchModeOff', hint: 'searchModeOffHint' },
  { value: 'smart', label: 'searchModeSmart', hint: 'searchModeSmartHint' },
  { value: 'standard', label: 'searchModeStandard', hint: 'searchModeStandardHint' },
  { value: 'strict', label: 'searchModeStrict', hint: 'searchModeStrictHint' },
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
  return (
    <button
      type="button"
      className={clsx(chatStyles.toggle, mode !== 'off' && chatStyles.selected)}
      aria-label={t('searchMode')}
      title={`${t(current.label)} · ${t(current.hint)}`}
      onClick={() => setSearchMode(next.value)}
    >
      <IconGlobeLanguageOutline14 />
      <span className={chatStyles.toggleLabel}>{t(current.label)}</span>
    </button>
  )
}
