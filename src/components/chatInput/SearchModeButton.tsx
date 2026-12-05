import { clsx } from 'clsx'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { IconCheckOutline16, IconGlobeLanguageOutline14 } from '../base/icons.js'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { setSearchMode, useSettings, type SearchMode } from '../../services/settings.js'
import chatStyles from './ChatInput.module.css'
import styles from './SearchModeButton.module.css'

type ModeOption = { value: SearchMode; label: TranslationKey; hint: TranslationKey }

const MODES: ModeOption[] = [
  { value: 'off', label: 'searchModeOff', hint: 'searchModeOffHint' },
  { value: 'smart', label: 'searchModeSmart', hint: 'searchModeSmartHint' },
  { value: 'standard', label: 'searchModeStandard', hint: 'searchModeStandardHint' },
  { value: 'strict', label: 'searchModeStrict', hint: 'searchModeStrictHint' },
]

/**
 * 「更好的联网搜索」扩展下的搜索按钮：点开选择关闭 / 智能 / 标准 / 严格，
 * 关闭扩展时由调用方继续使用原来的开关按钮。
 */
export const SearchModeButton = () => {
  const t = useTranslate()
  const mode = useSettings((state) => state.searchMode)
  const [open, setOpen] = useState(false)
  const { anchorRef, floatingRef, position } = useAnchoredPosition<
    HTMLButtonElement,
    HTMLDivElement
  >(open, { side: 'top', align: 'start', maxHeight: 300, minSpace: 140 })
  useDismiss(open, [anchorRef, floatingRef], () => setOpen(false), { captureEscape: true })
  const current = MODES.find((item) => item.value === mode)
  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        className={clsx(chatStyles.toggle, mode !== 'off' && chatStyles.selected)}
        aria-label={t('search')}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={t('searchMode')}
        onClick={() => setOpen((value) => !value)}
      >
        <IconGlobeLanguageOutline14 />
        <span className={chatStyles.toggleLabel}>{current ? t(current.label) : t('search')}</span>
      </button>
      {open
        ? createPortal(
            <div
              ref={floatingRef}
              className={styles.menu}
              style={position ?? undefined}
              role="listbox"
              aria-label={t('searchMode')}
            >
              {MODES.map((item) => (
                <div
                  key={item.value}
                  role="option"
                  aria-selected={item.value === mode}
                  className={styles.option}
                  onClick={() => {
                    setOpen(false)
                    setSearchMode(item.value)
                  }}
                >
                  <span className={styles.text}>
                    <span className={styles.label}>{t(item.label)}</span>
                    <span className={styles.hint}>{t(item.hint)}</span>
                  </span>
                  {item.value === mode ? <IconCheckOutline16 /> : null}
                </div>
              ))}
            </div>,
            document.body
          )
        : null}
    </>
  )
}
