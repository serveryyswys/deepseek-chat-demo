import clsx from 'clsx'
import { useRef, useState, useEffect, type ReactNode } from 'react'
import {
  IconCommitOutline14,
  IconDarkOutline16,
  IconDataOutline16,
  IconDownloadOutline16,
  IconFollowsystemOutline16,
  IconInfoCircleOutline16,
  IconLightOutline16,
  IconLoadingOutline16,
  IconRightUpOutline14,
  IconSettingsOutline16,
  IconThinkOutline16,
  IconUploadOutline14,
} from '../base/icons.js'
import {
  BackupError,
  clearHistory,
  exportHistory,
  importHistory,
} from '../../services/chat/backup.js'
import { useIsMobile } from '../../app/viewport.js'
import { useChatStore } from '../../services/chat/store.js'
import { regionCodes, getRegionName, provinces } from '../../services/location.js'
import {
  isChineseBrowser,
  setBudgetLimit,
  setBudgetLimitEnabled,
  setCotProvider,
  setCotTranslationEnabled,
  setDynamicModels,
  setExtensionsEnabled,
  setFineReadingEnabled,
  setMaxSubagentDepth,
  setSubagentsEnabled,
  setCursorEnabled,
  setForkEnabled,
  setOutputSpeed,
  setLocale,
  setLocation,
  setRegenerateLimit,
  setRegenerateLimitEnabled,
  setRateLimitCount,
  setRateLimitEnabled,
  setRateLimitWindow,
  setSafetyCheckEnabled,
  setSafetyCheckLevel,
  setSuggestionsEnabled,
  setThemePreference,
  setTtsVoice,
  useSettings,
  type ThemePreference,
} from '../../services/settings.js'
import { resetModels, useModels } from '../../services/models.js'
import { useTranslate, type TranslationKey, type TranslationMessage } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { Select } from '../base/Select.js'
import { showToast } from '../base/toastState.js'
import { ApiKeyConfirm, ApiKeyField, useApiKeyEditor } from './ApiKeyField.js'
import { closeSettings, useSettingsDialog, type SettingsSection } from './settingsDialogState.js'
import styles from './Settings.module.css'

/**
 * 设置弹窗：分「通用设置」（主题、语言、朗读音色、位置）与「数据管理」（API Key、导入、导出、删除）。
 * 桌面端为居中弹窗、左侧导航；移动端为底部弹层、导航横排在内容上方
 */
export const SettingsDialog = () => {
  const open = useSettingsDialog((state) => state.open)
  const historyImport = useHistoryImport()
  return open ? <SettingsContent historyImport={historyImport} /> : null
}

const sections: { value: SettingsSection; label: TranslationKey; icon: ReactNode }[] = [
  {
    value: 'general',
    label: 'settingDialogAsideGeneralOptionLabel',
    icon: <IconSettingsOutline16 />,
  },
  {
    value: 'extensions',
    label: 'settingDialogAsideExtensionsOptionLabel',
    icon: <IconThinkOutline16 />,
  },
  { value: 'data', label: 'settingDialogAsideDataOptionLabel', icon: <IconDataOutline16 /> },
  {
    value: 'about',
    label: 'settingDialogAsideAboutOptionLabel',
    icon: <IconInfoCircleOutline16 />,
  },
]

const SettingsContent = ({
  historyImport,
}: {
  historyImport: ReturnType<typeof useHistoryImport>
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  // 打开时按调用方指定的分组选中，之后在弹窗内切换
  const [section, setSection] = useState(() => useSettingsDialog.getState().section)
  // 切换分组不丢失正在输入的 API Key
  const apiKeyEditor = useApiKeyEditor()
  const historyDelete = useHistoryDelete()
  const replacingHistory = useChatStore((state) => state.importingHistory)
  const historyBusy = historyImport.busy || historyDelete.busy || replacingHistory
  return (
    <>
      <Modal
        title={t('settings')}
        closable
        className={styles.dialog}
        mainClassName={styles.dialogMain}
        onClose={() => {
          if (!historyDelete.busy) {
            historyImport.dismiss()
            closeSettings()
          }
        }}
      >
        <div role="tablist" className={styles.navigation}>
          {sections.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={section === item.value}
              className={clsx(styles.navItem, section === item.value && styles.navItemActive)}
              onClick={() => setSection(item.value)}
            >
              {item.icon}
              {t(item.label)}
            </button>
          ))}
        </div>
        <div role="tabpanel" className={styles.content}>
          {section === 'general' ? (
            <>
              <ThemeSetting />
              <LocaleSetting />
              <OutputSpeedSetting />
              <TtsVoiceSetting />
              <LocationSetting />
              <RegenerateLimitSetting />
              <RateLimitSetting />
              <DailyBudgetSetting />
              <SafetyCheckSetting />
            </>
          ) : section === 'extensions' ? (
            <ExtensionsSettings />
          ) : section === 'about' ? (
            <AboutSettings />
          ) : (
            <>
              <ApiKeyField editor={apiKeyEditor} />
              <ImportHistory historyImport={historyImport} disabled={historyBusy} />
              <ExportHistory disabled={historyBusy} />
              <SettingCell
                label={t('deleteAllSessions')}
                status={null}
                action={
                  <Button
                    variant="dangerOutlined"
                    size="m"
                    className={styles.cellButton}
                    disabled={historyBusy}
                    onClick={historyDelete.open}
                  >
                    {t('delete')}
                  </Button>
                }
              />
              {isMobile ? <ApiKeyConfirm editor={apiKeyEditor} /> : null}
            </>
          )}
        </div>
      </Modal>
      {historyImport.file ? <ImportConfirm historyImport={historyImport} /> : null}
      {historyDelete.opened ? <DeleteAllConfirm historyDelete={historyDelete} /> : null}
    </>
  )
}

/** 删除确认保留在设置之上；失败可重试，成功只关闭确认弹窗。 */
const DeleteAllConfirm = ({
  historyDelete,
}: {
  historyDelete: ReturnType<typeof useHistoryDelete>
}) => {
  const t = useTranslate()
  return (
    <Modal
      title={t('deleteAllSessionsModalTitle')}
      className={styles.deleteConfirm}
      onClose={historyDelete.cancel}
      footer={
        <div className={styles.deleteActions} aria-busy={historyDelete.busy}>
          <Button
            variant="outlined"
            autoFocus
            disabled={historyDelete.busy}
            onClick={historyDelete.cancel}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={historyDelete.busy}
            onClick={() => void historyDelete.confirm()}
          >
            {t(historyDelete.busy ? 'historyDeleting' : 'deleteAllSessions')}
          </Button>
        </div>
      }
    >
      {t('deleteAllSessionsModalDescription')}
    </Modal>
  )
}

const useHistoryDelete = () => {
  const [opened, setOpened] = useState(false)
  const [busy, setBusy] = useState(false)
  const deleting = useRef(false)

  const confirm = async () => {
    if (deleting.current) {
      return
    }
    deleting.current = true
    setBusy(true)
    try {
      await clearHistory()
      setOpened(false)
      showToast({ key: 'historyDeleted' })
    } catch {
      showToast({ key: 'historyDeleteFailed', type: 'error' })
    } finally {
      deleting.current = false
      setBusy(false)
    }
  }

  return {
    opened,
    busy,
    open: () => setOpened(true),
    cancel: () => {
      if (!deleting.current) {
        setOpened(false)
      }
    },
    confirm,
  }
}

const LocationSetting = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const location = useSettings((state) => state.location)
  const province =
    location?.region === 'CN'
      ? provinces.find((item) => item.code === location.province)
      : undefined

  return (
    <SettingCell
      label={t('settingsLocation')}
      status={null}
      className={styles.locationCell}
      action={
        <div className={styles.locationSelectors}>
          {isChineseBrowser() ? (
            <>
              <Select
                ariaLabel={t('settingsLocationProvince')}
                className={styles.provinceSelect}
                value={province?.code ?? ''}
                placeholder={t('settingsLocationProvince')}
                options={provinces.map((item) => ({ value: item.code, label: item.name }))}
                onChange={(value) => {
                  if (value !== province?.code) {
                    setLocation({ region: 'CN', province: value })
                  }
                }}
              />
              <Select
                ariaLabel={t('settingsLocationCity')}
                className={styles.citySelect}
                value={province ? (location?.city ?? '') : ''}
                disabled={!province?.cities.length}
                placeholder={t('settingsLocationCity')}
                options={
                  province?.cities.map((item) => ({ value: item.code, label: item.name })) ?? []
                }
                onChange={(value) => {
                  if (province) {
                    setLocation({ region: 'CN', province: province.code, city: value })
                  }
                }}
              />
            </>
          ) : (
            <Select
              ariaLabel={t('settingsLocationRegion')}
              className={styles.regionSelect}
              value={location?.region ?? ''}
              placeholder={t('settingsLocationRegion')}
              options={regionCodes
                .map((code) => ({ value: code, label: getRegionName(code, locale) }))
                .sort((a, b) => a.label.localeCompare(b.label, locale))}
              onChange={(value) => setLocation({ region: value })}
            />
          )}
        </div>
      }
    />
  )
}

const LocaleSetting = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  return (
    <SettingCell
      label={t('settingsLocalePreference')}
      status={null}
      action={
        <Select
          ariaLabel={t('settingsLocalePreference')}
          value={locale}
          options={[
            { value: 'zh-CN', label: t('settingsLocaleZhCN'), lang: 'zh-CN' },
            { value: 'en-US', label: t('settingsLocaleEnUS'), lang: 'en' },
          ]}
          onChange={setLocale}
        />
      }
    />
  )
}

/** 朗读音色：stella（海星，女声）/ tide（暗潮，男声） */
const TtsVoiceSetting = () => {
  const t = useTranslate()
  const ttsVoice = useSettings((state) => state.ttsVoice)
  return (
    <SettingCell
      label={t('settingsTtsVoice')}
      status={null}
      action={
        <Select
          ariaLabel={t('settingsTtsVoice')}
          value={ttsVoice}
          options={[
            { value: 'stella', label: t('settingsTtsVoiceStella') },
            { value: 'tide', label: t('settingsTtsVoiceTide') },
          ]}
          onChange={setTtsVoice}
        />
      }
    />
  )
}

/** 限制开关：胶囊轨道 + 圆点，关闭时整体变灰；disabled 时不可点 */
const LimitSwitch = ({
  checked,
  label,
  disabled = false,
  onChange,
}: {
  checked: boolean
  label: string
  disabled?: boolean
  onChange: (checked: boolean) => void
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    aria-disabled={disabled}
    className={clsx(styles.switch, checked && styles.switchOn, disabled && styles.switchDisabled)}
    onClick={() => {
      if (!disabled) {
        onChange(!checked)
      }
    }}
  >
    <span className={styles.switchKnob} />
  </button>
)

/** 限制数值：失焦或回车时取整并夹到范围内，避免输入中间态写进设置 */
const LimitNumberInput = ({
  value,
  min,
  max,
  unit,
  label,
  disabled,
  fractionDigits = 0,
  onChange,
}: {
  value: number
  min: number
  max: number
  unit: string
  label: string
  disabled: boolean
  /** 允许的小数位，金额用 2，次数与秒数用 0 */
  fractionDigits?: number
  onChange: (value: number) => void
}) => {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  const commit = () => {
    const factor = 10 ** fractionDigits
    const parsed = Math.round(Number(text) * factor) / factor
    const next = Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : value
    setText(String(next))
    if (next !== value) {
      onChange(next)
    }
  }
  return (
    <label className={styles.limitNumber}>
      <input
        type="number"
        inputMode={fractionDigits > 0 ? 'decimal' : 'numeric'}
        aria-label={label}
        className={styles.numberInput}
        min={min}
        max={max}
        step={1 / 10 ** fractionDigits}
        value={text}
        disabled={disabled}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            commit()
          }
        }}
      />
      <span className={styles.limitUnit}>{unit}</span>
    </label>
  )
}

/** 重新生成次数限制：同一回答累计达到上限后不再请求，与官网 regenerate_quota 一致 */
const RegenerateLimitSetting = () => {
  const t = useTranslate()
  const enabled = useSettings((state) => state.regenerateLimitEnabled)
  const limit = useSettings((state) => state.regenerateLimit)
  return (
    <SettingCell
      label={t('settingsRegenerateLimit')}
      description={t('settingsRegenerateLimitDescription')}
      status={null}
      action={
        <div className={styles.limitControl}>
          <LimitSwitch
            checked={enabled}
            label={t('settingsRegenerateLimit')}
            onChange={setRegenerateLimitEnabled}
          />
          <LimitNumberInput
            value={limit}
            min={1}
            max={99}
            unit={t('settingsLimitTimesUnit')}
            label={t('settingsRegenerateLimit')}
            disabled={!enabled}
            onChange={setRegenerateLimit}
          />
        </div>
      }
    />
  )
}

/** 输出速率：控制正文在前端的展示速度，模型仍按原速生成 */
const OutputSpeedSetting = () => {
  const t = useTranslate()
  const outputSpeed = useSettings((state) => state.outputSpeed)
  return (
    <SettingCell
      label={t('settingsOutputSpeed')}
      description={t('settingsOutputSpeedDescription')}
      status={null}
      action={
        <Select
          ariaLabel={t('settingsOutputSpeed')}
          value={String(outputSpeed)}
          options={[
            { value: '0', label: t('outputSpeedFollow') },
            { value: '30', label: t('outputSpeedSlow') },
            { value: '60', label: t('outputSpeedMedium') },
            { value: '120', label: t('outputSpeedFast') },
          ]}
          onChange={(value) => setOutputSpeed(Number(value))}
        />
      }
    />
  )
}

/** 修改频率限制：单位时间内最多修改输入或重新生成几次 */
const RateLimitSetting = () => {
  const t = useTranslate()
  const enabled = useSettings((state) => state.rateLimitEnabled)
  const window = useSettings((state) => state.rateLimitWindow)
  const count = useSettings((state) => state.rateLimitCount)
  return (
    <SettingCell
      label={t('settingsRateLimit')}
      description={t('settingsRateLimitDescription')}
      status={null}
      action={
        <div className={styles.limitControl}>
          <LimitSwitch
            checked={enabled}
            label={t('settingsRateLimit')}
            onChange={setRateLimitEnabled}
          />
          <LimitNumberInput
            value={window}
            min={1}
            max={3600}
            unit={t('settingsLimitSecondsUnit')}
            label={t('settingsRateLimitWindow')}
            disabled={!enabled}
            onChange={setRateLimitWindow}
          />
          <LimitNumberInput
            value={count}
            min={1}
            max={99}
            unit={t('settingsLimitTimesUnit')}
            label={t('settingsRateLimitCount')}
            disabled={!enabled}
            onChange={setRateLimitCount}
          />
        </div>
      }
    />
  )
}

/** 防沉迷：当日消费金额上限，达到后当天不再请求，次日 01:00 恢复 */
const DailyBudgetSetting = () => {
  const t = useTranslate()
  const enabled = useSettings((state) => state.budgetLimitEnabled)
  const limit = useSettings((state) => state.budgetLimit)
  return (
    <SettingCell
      label={t('settingsDailyBudget')}
      description={t('settingsDailyBudgetDescription')}
      status={null}
      action={
        <div className={styles.limitControl}>
          <LimitSwitch
            checked={enabled}
            label={t('settingsDailyBudget')}
            onChange={setBudgetLimitEnabled}
          />
          <LimitNumberInput
            value={limit}
            min={0.01}
            max={9999}
            unit={t('settingsLimitYuanUnit')}
            label={t('settingsDailyBudget')}
            disabled={!enabled}
            fractionDigits={2}
            onChange={setBudgetLimit}
          />
        </div>
      }
    />
  )
}

/**
 * 内容安全审核：请求里的 safety_check。官方 chat-demo 固定用 high，
 * 这里默认沿用，可降到 low 或关闭（不传该字段）。
 */
const SafetyCheckSetting = () => {
  const t = useTranslate()
  const enabled = useSettings((state) => state.safetyCheckEnabled)
  const level = useSettings((state) => state.safetyCheckLevel)
  return (
    <SettingCell
      label={t('settingsSafetyCheck')}
      description={t('settingsSafetyCheckDescription')}
      status={null}
      action={
        <div className={styles.limitControl}>
          <Select
            ariaLabel={t('settingsSafetyCheckLevel')}
            value={level}
            disabled={!enabled}
            options={[
              { value: 'high', label: t('settingsSafetyCheckHigh') },
              { value: 'low', label: t('settingsSafetyCheckLow') },
            ]}
            onChange={(value) => setSafetyCheckLevel(value === 'low' ? 'low' : 'high')}
          />
          <LimitSwitch
            checked={enabled}
            label={t('settingsSafetyCheck')}
            onChange={setSafetyCheckEnabled}
          />
        </div>
      }
    />
  )
}

/**
 * 扩展功能：输入框内的模型选择器与推理等级滑条。
 * 滑条参考 Microqian2th 的开源插件 dsh-codex-effort-slider（MIT）。
 */
const ExtensionsSettings = () => {
  const t = useTranslate()
  const apiKey = useSettings((state) => state.apiKey)
  const extensionsEnabled = useSettings((state) => state.extensionsEnabled)
  const dynamicModels = useSettings((state) => state.dynamicModels)
  const cotTranslationEnabled = useSettings((state) => state.cotTranslationEnabled)
  const cotProvider = useSettings((state) => state.cotProvider)
  const suggestionsEnabled = useSettings((state) => state.suggestionsEnabled)
  const fineReadingEnabled = useSettings((state) => state.fineReadingEnabled)
  const subagentsEnabled = useSettings((state) => state.subagentsEnabled)
  const maxSubagentDepth = useSettings((state) => state.maxSubagentDepth)
  const cursorEnabled = useSettings((state) => state.cursorEnabled)
  const forkEnabled = useSettings((state) => state.forkEnabled)
  const modelStatus = useModels((state) => state.status)
  const refresh = useModels((state) => state.refresh)

  // 没有 API Key 时动态模型不可用：自动关掉并清掉已取到的列表
  useEffect(() => {
    if (!apiKey && dynamicModels) {
      setDynamicModels(false)
      resetModels()
    }
  }, [apiKey, dynamicModels])

  // 打开面板时补一次请求；取到结果或失败后不再重复
  useEffect(() => {
    if (dynamicModels && apiKey && modelStatus === 'idle') {
      void refresh(apiKey)
    }
  }, [apiKey, dynamicModels, modelStatus, refresh])

  return (
    <>
      <SettingCell
        label={t('settingsExtensions')}
        description={t('settingsExtensionsDescription')}
        status={null}
        action={
          <LimitSwitch
            checked={extensionsEnabled}
            label={t('settingsExtensions')}
            onChange={setExtensionsEnabled}
          />
        }
      />
      <SettingCell
        label={t('settingsDynamicModels')}
        description={
          apiKey
            ? modelStatus === 'error'
              ? t('settingsDynamicModelsFailed')
              : t('settingsDynamicModelsDescription')
            : t('settingsDynamicModelsNoKey')
        }
        status={null}
        action={
          <LimitSwitch
            checked={dynamicModels}
            label={t('settingsDynamicModels')}
            disabled={!apiKey}
            onChange={(next) => {
              setDynamicModels(next)
              if (next) {
                void refresh(apiKey ?? '')
              } else {
                resetModels()
              }
            }}
          />
        }
      />
      <SettingCell
        label={t('settingsCotTranslation')}
        description={t('settingsCotTranslationDescription')}
        status={null}
        action={
          <div className={styles.limitControl}>
            <Select
              ariaLabel={t('settingsCotProvider')}
              value={cotProvider}
              disabled={!cotTranslationEnabled}
              options={[
                { value: 'google', label: t('settingsCotProviderGoogle') },
                { value: 'bing', label: t('settingsCotProviderBing') },
              ]}
              onChange={(value) => setCotProvider(value === 'bing' ? 'bing' : 'google')}
            />
            <LimitSwitch
              checked={cotTranslationEnabled}
              label={t('settingsCotTranslation')}
              onChange={setCotTranslationEnabled}
            />
          </div>
        }
      />
      <SettingCell
        label={t('settingsSuggestions')}
        description={t('settingsSuggestionsDescription')}
        status={null}
        action={
          <LimitSwitch
            checked={suggestionsEnabled}
            label={t('settingsSuggestions')}
            onChange={setSuggestionsEnabled}
          />
        }
      />
      <SettingCell
        label={t('settingsFineReading')}
        description={t('settingsFineReadingDescription')}
        status={null}
        action={
          <LimitSwitch
            checked={fineReadingEnabled}
            label={t('settingsFineReading')}
            onChange={setFineReadingEnabled}
          />
        }
      />
      <SettingCell
        label={t('settingsSubagents')}
        description={t('settingsSubagentsDescription')}
        status={null}
        action={
          <div className={styles.limitControl}>
            <Select
              ariaLabel={t('settingsSubagentDepth')}
              value={String(maxSubagentDepth)}
              disabled={!subagentsEnabled}
              options={[1, 2, 3, 4].map((value) => ({
                value: String(value),
                label: `${t('settingsSubagentDepth')} ${value}`,
              }))}
              onChange={(value) => setMaxSubagentDepth(Number(value))}
            />
            <LimitSwitch
              checked={subagentsEnabled}
              label={t('settingsSubagents')}
              onChange={setSubagentsEnabled}
            />
          </div>
        }
      />
      <SettingCell
        label={t('settingsCursor')}
        description={t('settingsCursorDescription')}
        status={null}
        action={
          <LimitSwitch
            checked={cursorEnabled}
            label={t('settingsCursor')}
            onChange={setCursorEnabled}
          />
        }
      />
      <SettingCell
        label={t('settingsFork')}
        description={t('settingsForkDescription')}
        status={null}
        action={
          <LimitSwitch checked={forkEnabled} label={t('settingsFork')} onChange={setForkEnabled} />
        }
      />
    </>
  )
}

/** 本项目仓库与全部上游项目（均为 MIT） */
const REPO_URL = 'https://github.com/serveryyswys/deepseek-chat-demo'
const BASE_URL = 'https://github.com/deepseek-ai/chat-demo'
const SLIDER_URL = 'https://github.com/Microqian2th/dsh-codex-effort-slider'
const HARNESS_URL = 'https://github.com/deepseek-ai/deepseek-harness'

/**
 * 上游项目的许可声明：按 MIT 的常规写法保留「版权行 + 许可证」，
 * 文中给出的版权行取自各自的 LICENSE 文件。
 */
const CREDITS = [
  {
    role: 'aboutBaseProject' as const,
    name: 'deepseek-ai/chat-demo',
    url: BASE_URL,
    notice: 'Copyright (c) 2026 DeepSeek · MIT License',
  },
  {
    role: 'aboutSliderProject' as const,
    name: 'dsh-codex-effort-slider',
    url: SLIDER_URL,
    notice: 'Copyright (c) 2026 dsh-codex-effort-slider contributors · MIT License',
  },
  {
    role: 'aboutHarnessProject' as const,
    name: 'deepseek-ai/deepseek-harness',
    url: HARNESS_URL,
    notice: 'Copyright (c) 2026 DeepSeek · MIT License',
  },
]

/** 关于：项目定位、版本、仓库与开源许可声明 */
const AboutSettings = () => {
  const t = useTranslate()
  return (
    <div className={styles.about}>
      <div>
        <div className={styles.aboutName}>DeepSeek Chat Demo</div>
        <div className={styles.aboutMeta}>
          <span>{t('aboutVersion', { version: __APP_VERSION__ })}</span>
          {__COMMIT_HASH__ ? (
            <>
              <span aria-hidden>·</span>
              <span className={styles.aboutCommit}>
                <IconCommitOutline14 />
                {__COMMIT_HASH__}
              </span>
            </>
          ) : null}
          {__COMMIT_DATE__ ? (
            <>
              <span aria-hidden>·</span>
              <span>{__COMMIT_DATE__}</span>
            </>
          ) : null}
        </div>
      </div>
      <p className={styles.aboutText}>{t('aboutDescription')}</p>
      <div className={styles.aboutRows}>
        <div className={styles.aboutRow}>
          <span>{t('aboutRepository')}</span>
          <a className={styles.link} href={REPO_URL} target="_blank" rel="noreferrer">
            serveryyswys/deepseek-chat-demo
            <IconRightUpOutline14 />
          </a>
        </div>
        <div className={styles.aboutRow}>
          <span>{t('aboutLicense')}</span>
          <span className={styles.aboutBadge}>MIT</span>
        </div>
      </div>
      <div>
        <div className={styles.aboutSectionTitle}>{t('aboutAcknowledgement')}</div>
        <div className={styles.credits}>
          {CREDITS.map((credit) => (
            <div key={credit.name} className={styles.credit}>
              <div className={styles.creditTop}>
                <span className={styles.creditRole}>{t(credit.role)}</span>
                <a className={styles.link} href={credit.url} target="_blank" rel="noreferrer">
                  {credit.name}
                  <IconRightUpOutline14 />
                </a>
              </div>
              <span className={styles.creditNotice}>{credit.notice}</span>
            </div>
          ))}
        </div>
      </div>
      <p className={styles.aboutNote}>
        {t('aboutLicenseNote')}{' '}
        <a className={styles.inlineLink} href="static/license.txt" target="_blank" rel="noreferrer">
          {t('aboutLicenseFull')}
        </a>
      </p>
    </div>
  )
}

/** 覆盖导入的二次确认，叠在设置弹窗上 */
const ImportConfirm = ({
  historyImport,
}: {
  historyImport: ReturnType<typeof useHistoryImport>
}) => {
  const t = useTranslate()
  return (
    <Modal
      title={t('historyImportConfirmTitle')}
      className={styles.importConfirm}
      onClose={historyImport.cancel}
      footer={
        <>
          <Button variant="outlined" size="m" autoFocus onClick={historyImport.cancel}>
            {t('cancel')}
          </Button>
          <Button variant="dangerOutlined" size="m" onClick={() => void historyImport.confirm()}>
            {t('historyImportConfirm')}
          </Button>
        </>
      }
    >
      <div className={styles.importConfirmText}>{t('historyImportConfirmDescription')}</div>
    </Modal>
  )
}

const themeOptions: { value: ThemePreference; label: TranslationKey; icon: ReactNode }[] = [
  {
    value: 'light',
    label: 'avatarMenuSettingsDialogThemeSelectLightOption',
    icon: <IconLightOutline16 />,
  },
  {
    value: 'dark',
    label: 'avatarMenuSettingsDialogThemeSelectDarkOption',
    icon: <IconDarkOutline16 />,
  },
  {
    value: 'system',
    label: 'avatarMenuSettingsDialogThemeSelectSystemOption',
    icon: <IconFollowsystemOutline16 />,
  },
]

/**
 * 主题项：标题下方浅色 / 深色 / 跟随系统三个选块。
 * 与下方语言选项连续排列。
 */
const ThemeSetting = () => {
  const t = useTranslate()
  const themePreference = useSettings((state) => state.themePreference)
  const label = t('avatarMenuSettingsDialogThemeItemLabel')
  return (
    <div className={styles.theme}>
      {label}
      <div role="radiogroup" aria-label={label} className={styles.themeOptions}>
        {themeOptions.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={themePreference === option.value}
            className={clsx(
              styles.themeOption,
              themePreference === option.value && styles.themeOptionSelected
            )}
            onClick={() => setThemePreference(option.value)}
          >
            {option.icon}
            {t(option.label)}
          </button>
        ))}
      </div>
    </div>
  )
}

/** `reason` 为失败原因的文案 key，展示时按当前语言翻译后填入 `message` 参数。 */
type Status = (TranslationMessage & { error?: boolean; reason?: TranslationKey }) | null

/** 导出失败附带原因：预期的错误用对应文案作原因，其他错误用错误信息。 */
const errorStatus = (key: TranslationKey, error: unknown): Status => ({
  key,
  ...(error instanceof BackupError
    ? { reason: error.key }
    : { params: { message: error instanceof Error ? error.message : String(error) } }),
  error: true,
})

const SettingCell = ({
  label,
  description,
  status,
  action,
  className,
}: {
  label: string
  description?: string
  status: Status
  action: ReactNode
  className?: string
}) => {
  const t = useTranslate()
  return (
    <div className={clsx(styles.cell, styles.row, className)}>
      <div className={styles.text}>
        <div className={styles.label}>{label}</div>
        {status || description ? (
          <div className={clsx(styles.description, status?.error && styles.error)}>
            {status
              ? t(status.key, status.reason ? { message: t(status.reason) } : status.params)
              : description}
          </div>
        ) : null}
      </div>
      {action}
    </div>
  )
}

/** 选文件后先提示覆盖；确认后才检查文件并执行导入，任何错误都提示导入失败。 */
const useHistoryImport = () => {
  const [file, setFile] = useState<File | null>(null)
  const [progress, setProgress] = useState<{ processed: number; total?: number } | null>(null)
  const [status, setStatus] = useState<Status>(null)
  const importing = useRef(false)

  const confirm = async () => {
    if (!file || importing.current) {
      return
    }
    importing.current = true
    setFile(null)
    setProgress({ processed: 0 })
    setStatus(null)
    try {
      const count = await importHistory(file, (processed, total) =>
        setProgress({ processed, total })
      )
      setStatus({ key: count === 1 ? 'historyImportedOne' : 'historyImported', params: { count } })
    } catch {
      setStatus({ key: 'historyImportFailed', error: true })
    } finally {
      importing.current = false
      setProgress(null)
    }
  }

  return {
    file,
    busy: progress !== null,
    progress,
    status,
    select: setFile,
    cancel: () => setFile(null),
    dismiss: () => {
      setFile(null)
      setStatus(null)
    },
    confirm,
  }
}

/** 导入 = 覆盖：用选中文件替换本地全部会话与附件。 */
const ImportHistory = ({
  historyImport,
  disabled,
}: {
  historyImport: ReturnType<typeof useHistoryImport>
  disabled: boolean
}) => {
  const t = useTranslate()
  const inputRef = useRef<HTMLInputElement>(null)
  const { progress } = historyImport

  return (
    <SettingCell
      className={progress ? styles.importing : undefined}
      label={t('historyImport')}
      description={t('historyImportDescription')}
      status={historyImport.status}
      action={
        <>
          <Button
            variant="outlined"
            size="m"
            className={clsx(styles.cellButton, styles.uploadButton)}
            aria-busy={historyImport.busy}
            aria-label={historyImport.busy ? t('historyImport') : undefined}
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
          >
            {progress ? (
              <IconLoadingOutline16 />
            ) : (
              <>
                <IconUploadOutline14 />
                {t('upload')}
              </>
            )}
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept=".zip,application/zip,application/x-zip-compressed"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) {
                historyImport.select(file)
              }
            }}
          />
          {progress?.total !== undefined && (
            <div className={styles.importProgress}>
              <div
                className={styles.importTrack}
                role="progressbar"
                aria-label={t('historyImport')}
                aria-valuemin={0}
                aria-valuemax={progress.total}
                aria-valuenow={progress.processed}
              >
                <span
                  style={{
                    width: `${progress.total ? (progress.processed / progress.total) * 100 : 0}%`,
                  }}
                />
              </div>
              <span>
                {progress.processed} / {progress.total}
              </span>
            </div>
          )}
        </>
      }
    />
  )
}

/** 将全部会话及图片导出为 ZIP 文件并下载 */
const ExportHistory = ({ disabled }: { disabled: boolean }) => {
  const t = useTranslate()
  const empty = useChatStore((state) => state.sessions.length === 0)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<Status>(null)

  const onExport = async () => {
    setBusy(true)
    setStatus(null)
    try {
      const { name, blob } = await exportHistory()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (error) {
      setStatus(errorStatus('historyExportFailed', error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingCell
      label={t('exportAllLabel')}
      description={t('historyExportDescription')}
      status={status}
      action={
        <Button
          variant="outlined"
          size="m"
          className={styles.cellButton}
          disabled={disabled || busy || empty}
          onClick={() => void onExport()}
        >
          <IconDownloadOutline16 />
          {t('exportAllDownload')}
        </Button>
      }
    />
  )
}
