import clsx from 'clsx'
import { useRef, useState, useEffect, type ReactNode } from 'react'
import {
  IconCommitOutline14,
  IconDarkOutline16,
  IconDataOutline16,
  IconDownloadOutline16,
  IconFollowsystemOutline16,
  IconImageOutline16,
  IconInfoCircleOutline16,
  IconLightOutline16,
  IconLoadingOutline16,
  IconRightUpOutline14,
  IconSettingsOutline16,
  IconSlidersOutline16,
  IconDatabaseOutline16,
  IconThinkOutline16,
  IconUploadOutline14,
} from '../base/icons.js'
import {
  BackupError,
  clearHistory,
  exportHistory,
  importHistory,
} from '../../services/chat/backup.js'
import { resetAll } from '../../services/reset.js'
import { useIsMobile } from '../../app/viewport.js'
import { useChatStore } from '../../services/chat/store.js'
import {
  DEFAULT_THINKING,
  FALLBACK_CONTEXT,
  addModel,
  addProvider,
  readProviderKey,
  removeModel,
  removeProvider,
  seedSpectrum,
  setAuxModel,
  setActiveModel,
  updateModel,
  updateProvider,
  useSpectrum,
  writeProviderKey,
} from '../../services/spectrum/store.js'
import { PROVIDER_PRESETS, type ProviderPreset } from '../../services/spectrum/catalog.js'
import { providerNeedsKey } from '../../services/spectrum/auth.js'
import {
  ModelsUnsupportedError,
  fetchProviderModels,
  testModel,
  type RemoteModel,
} from '../../services/spectrum/remote.js'
import {
  CAPABILITY_ORDER,
  PROTOCOLS,
  emptyPricing,
  type Capability,
  type ModelConfig,
  type ModelPricing,
  type ParamValue,
  type PeakRule,
  type PriceRate,
  type PriceWindow,
  type ProviderConfig,
  type ThinkingLevel,
} from '../../services/spectrum/types.js'
import { BILLING_MODES, type BillingMode } from '../../services/spectrum/types.js'
import { checkPeaks, checkWindows, type WindowIssue } from '../../services/spectrum/pricing.js'
import {
  kickDevice,
  readAudit,
  saveAdminKey,
  type DeviceRecord,
} from '../../services/sync/audit.js'
import { syncConfig } from '../../services/sync/index.js'
import {
  SPEECH_PRESETS,
  addSpeech,
  findSpeechPreset,
  readSpeechKey,
  removeSpeech,
  setActiveSpeech,
  updateSpeech,
  useSpeech,
  writeSpeechKey,
  type SpeechKind,
} from '../../services/spectrum/speech.js'
import {
  SEARCH_PRESETS,
  addSearchProvider,
  findSearchPreset,
  readSearchKey,
  removeSearch,
  setActiveSearch,
  setSearchRole,
  updateSearch,
  useSearch,
  writeSearchKey,
  type SearchEntry,
} from '../../services/spectrum/search.js'
import { DEFAULT_RELAY } from '../../services/chat/relay.js'
import { setSpectrumEnabled } from '../../services/settings.js'
import { regionCodes, getRegionName, provinces } from '../../services/location.js'
import {
  isChineseBrowser,
  setBudgetLimit,
  setBudgetLimitEnabled,
  setCotProvider,
  setCotTranslationEnabled,
  setCustomPrompt,
  setCustomPromptEnabled,
  setReminderBirthdayEnabled,
  setReminderLocationEnabled,
  setReminderModelEnabled,
  setReminderTimeEnabled,
  setReminderTimeMode,
  setReminderUserEnabled,
  setUserBirthday,
  setUserName,
  setExtensionsEnabled,
  setFineReadingEnabled,
  setMaxSubagentDepth,
  setModelParamsEnabled,
  setSubagentLifeMinutes,
  setSubagentLifeMode,
  setSubagentModelId,
  setSubagentModelMode,
  setSubagentsEnabled,
  setCursorEnabled,
  setForkEnabled,
  setSpoilerEnabled,
  setCardEnabled,
  setBalanceToolEnabled,
  setClaudeRoleplayEnabled,
  setGalleryEnabled,
  setBetterSearchEnabled,
  setSearchMode,
  setImageGenApiKey,
  setImageGenBaseUrl,
  setImageGenCount,
  setImageGenEnabled,
  setImageGenModel,
  setImageGenSize,
  setImageGenSupportsEdit,
  setOutputSpeed,
  setLocale,
  setLocation,
  setRegenerateLimit,
  setRegenerateLimitEnabled,
  setRateLimitCount,
  setRateLimitEnabled,
  setRateLimitWindow,
  setSafetyCheckEnabled,
  setSuggestionsEnabled,
  setSyncAccessKey,
  setSyncBucket,
  setSyncEnabled,
  setSyncEndpoint,
  setSyncAdminKey,
  setSyncIntervalMinutes,
  setSyncParallel,
  setSyncConcurrency,
  setSyncTurbo,
  setSyncTurboConcurrency,
  setSyncRestore,
  setSyncSettings,
  setSettingsSource,
  TURBO_CONCURRENCY,
  setSyncPrefix,
  setSyncRegion,
  setSyncSecretKey,
  setSyncUsePathStyle,
  setThemePreference,
  setTtsVoice,
  useSettings,
  type ThemePreference,
} from '../../services/settings.js'
import { recoverFromCloud, syncNow, useSyncStatus } from '../../services/sync/index.js'
import { isDebugMode } from '../../services/debug.js'
import { useTranslate, type TranslationKey, type TranslationMessage } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { Select } from '../base/Select.js'
import { showToast } from '../base/toastState.js'
import { ApiKeyConfirm, ApiKeyField, useApiKeyEditor } from './ApiKeyField.js'
import { closeSettings, useSettingsDialog, type SettingsSection } from './settingsDialogState.js'
import { GallerySettings } from './GallerySettings.js'
import styles from './Settings.module.css'
import { PROVIDER_ICONS } from './providerIcons.js'
import { PARAM_KEYS, paramFields } from '../../services/spectrum/params.js'

/**
 * 设置弹窗：分「通用设置」（主题、语言、朗读音色、位置）与「数据管理」（API Key、导入、导出、删除）。
 * 桌面端为居中弹窗、左侧导航；移动端为底部弹层、导航横排在内容上方
 */
export const SettingsDialog = () => {
  const open = useSettingsDialog((state) => state.open)
  const historyImport = useHistoryImport()
  return open ? <SettingsContent historyImport={historyImport} /> : null
}

const sections: {
  value: SettingsSection
  label: TranslationKey
  icon: ReactNode
  /** 只在扩展里打开「调整模型参数」后出现 */
  requiresModelParams?: boolean
  /** 只在扩展里打开「协同存储」后出现 */
  requiresSync?: boolean
  /** 只在扩展里打开「图片生成」后出现 */
  requiresImage?: boolean
  /** 只在扩展里打开「图库」后出现 */
  requiresGallery?: boolean
  /** 只在扩展里打开「模型谱」后出现 */
  requiresSpectrum?: boolean
  /** 模型谱接管子代理后出现 */
  requiresSubagent?: boolean
}[] = [
  {
    value: 'general',
    label: 'settingDialogAsideGeneralOptionLabel',
    icon: <IconSettingsOutline16 />,
  },
  {
    value: 'params',
    label: 'settingDialogAsideModelParamsOptionLabel',
    icon: <IconSlidersOutline16 />,
    requiresModelParams: true,
  },
  {
    value: 'extensions',
    label: 'settingDialogAsideExtensionsOptionLabel',
    icon: <IconThinkOutline16 />,
  },
  {
    value: 'subagent',
    label: 'settingDialogAsideSubagentOptionLabel',
    icon: <IconThinkOutline16 />,
    requiresSubagent: true,
  },
  {
    value: 'spectrum',
    label: 'settingDialogAsideSpectrumOptionLabel',
    icon: <IconThinkOutline16 />,
    requiresSpectrum: true,
  },
  {
    value: 'image',
    label: 'settingDialogAsideImageOptionLabel',
    icon: <IconImageOutline16 />,
    requiresImage: true,
  },
  {
    value: 'gallery',
    label: 'settingDialogAsideGalleryOptionLabel',
    icon: <IconImageOutline16 />,
    requiresGallery: true,
  },
  {
    value: 'sync',
    label: 'settingDialogAsideSyncOptionLabel',
    icon: <IconDatabaseOutline16 />,
    requiresSync: true,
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
  const resetState = useResetAll()
  const replacingHistory = useChatStore((state) => state.importingHistory)
  const historyBusy = historyImport.busy || historyDelete.busy || replacingHistory
  const modelParamsEnabled = useSettings((state) => state.modelParamsEnabled)
  const syncEnabled = useSettings((state) => state.syncEnabled)
  const imageGenEnabled = useSettings((state) => state.imageGenEnabled)
  const galleryEnabled = useSettings((state) => state.galleryEnabled)
  const spectrumEnabled = useSettings((state) => state.spectrumEnabled)
  const subagentsEnabled = useSettings((state) => state.subagentsEnabled)
  // 「模型谱」「模型参数」「图片生成」「图库」「协同存储」页由扩展里的开关控制；关闭时退回通用设置
  const showSpectrum = spectrumEnabled
  // 模型谱接管子代理后，「子代理」设置集才出现
  const showSubagent = spectrumEnabled && subagentsEnabled
  // 模型谱接管采样参数，但提示词与提醒开关仍在这个页里，所以开启模型谱后不再隐藏
  const showParams = modelParamsEnabled || spectrumEnabled
  const showSync = syncEnabled
  const showImage = imageGenEnabled
  const showGallery = galleryEnabled
  const activeSection =
    (section === 'subagent' && !showSubagent) ||
    (section === 'spectrum' && !showSpectrum) ||
    (section === 'params' && !showParams) ||
    (section === 'sync' && !showSync) ||
    (section === 'image' && !showImage) ||
    (section === 'gallery' && !showGallery)
      ? 'general'
      : section
  return (
    <>
      <Modal
        title={t('settings')}
        closable
        className={clsx(
          styles.dialog,
          !isMobile && activeSection === 'spectrum' && styles.dialogWide
        )}
        mainClassName={styles.dialogMain}
        onClose={() => {
          if (!historyDelete.busy) {
            historyImport.dismiss()
            closeSettings()
          }
        }}
      >
        <div role="tablist" className={styles.navigation}>
          {sections
            .filter(
              (item) =>
                (!item.requiresSpectrum || showSpectrum) &&
                (!item.requiresSubagent || showSubagent) &&
                (!item.requiresModelParams || showParams) &&
                (!item.requiresSync || showSync) &&
                (!item.requiresImage || showImage) &&
                (!item.requiresGallery || showGallery)
            )
            .map((item) => (
              <button
                key={item.value}
                type="button"
                role="tab"
                aria-selected={activeSection === item.value}
                className={clsx(
                  styles.navItem,
                  activeSection === item.value && styles.navItemActive
                )}
                onClick={() => setSection(item.value)}
              >
                {item.icon}
                {t(item.label)}
              </button>
            ))}
        </div>
        <div role="tabpanel" className={styles.content}>
          {activeSection === 'subagent' ? (
            <SubagentSpectrumSettings />
          ) : activeSection === 'spectrum' ? (
            <SpectrumSettings />
          ) : activeSection === 'general' ? (
            <>
              <ThemeSetting />
              <LocaleSetting />
              <OutputSpeedSetting />
              {/* 模型谱里每条语音自己选音色，通用设置不再重复提供 */}
              {showSpectrum ? null : <TtsVoiceSetting />}
              <LocationSetting />
              <RegenerateLimitSetting />
              <RateLimitSetting />
              <DailyBudgetSetting />
              {/* 模型谱里每个模型自己带审核开关，开启后不再显示通用设置 */}
              {showSpectrum ? null : <SafetyCheckSetting />}
            </>
          ) : activeSection === 'params' ? (
            <ModelParamsSettings />
          ) : activeSection === 'extensions' ? (
            <ExtensionsSettings />
          ) : activeSection === 'image' ? (
            <ImageGenSettings />
          ) : activeSection === 'gallery' ? (
            <GallerySettings />
          ) : activeSection === 'sync' ? (
            <>
              <SyncSettings />
              <DeviceAudit />
            </>
          ) : activeSection === 'about' ? (
            <AboutSettings />
          ) : (
            <>
              {showSpectrum ? null : <ApiKeyField editor={apiKeyEditor} />}
              <ImportHistory historyImport={historyImport} disabled={historyBusy} />
              <ExportHistory disabled={historyBusy} />
              <SettingCell
                label={t(syncEnabled ? 'deleteAllSessionsSync' : 'deleteAllSessions')}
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
              <SettingCell
                label={t(syncEnabled ? 'resetAllSync' : 'resetAll')}
                status={null}
                action={
                  <Button
                    variant="dangerOutlined"
                    size="m"
                    className={styles.cellButton}
                    disabled={historyBusy}
                    onClick={resetState.open}
                  >
                    {t('resetAllAction')}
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
      {resetState.opened ? <ResetAllConfirm resetState={resetState} /> : null}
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
  const syncEnabled = useSettings((state) => state.syncEnabled)
  return (
    <Modal
      title={t(syncEnabled ? 'deleteAllSessionsSyncModalTitle' : 'deleteAllSessionsModalTitle')}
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
            {t(
              historyDelete.busy
                ? 'historyDeleting'
                : syncEnabled
                  ? 'deleteAllSessionsSync'
                  : 'deleteAllSessions'
            )}
          </Button>
        </div>
      }
    >
      {t(
        syncEnabled ? 'deleteAllSessionsSyncModalDescription' : 'deleteAllSessionsModalDescription'
      )}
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

/** 重置所有设置与会话：清完会重新加载页面，失败时留在确认框里 */
const useResetAll = () => {
  const [opened, setOpened] = useState(false)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)

  const confirm = async () => {
    if (running.current) {
      return
    }
    running.current = true
    setBusy(true)
    try {
      await resetAll()
    } catch {
      showToast({ key: 'resetAllFailed', type: 'error' })
      running.current = false
      setBusy(false)
    }
  }

  return {
    opened,
    busy,
    open: () => setOpened(true),
    cancel: () => {
      if (!running.current) {
        setOpened(false)
      }
    },
    confirm,
  }
}

const ResetAllConfirm = ({ resetState }: { resetState: ReturnType<typeof useResetAll> }) => {
  const t = useTranslate()
  const syncEnabled = useSettings((state) => state.syncEnabled)
  return (
    <Modal
      title={t(syncEnabled ? 'resetAllSyncModalTitle' : 'resetAllModalTitle')}
      className={styles.deleteConfirm}
      onClose={resetState.cancel}
      footer={
        <div className={styles.deleteActions} aria-busy={resetState.busy}>
          <Button
            variant="outlined"
            autoFocus
            disabled={resetState.busy}
            onClick={resetState.cancel}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={resetState.busy}
            onClick={() => void resetState.confirm()}
          >
            {t(syncEnabled ? 'resetAllSyncAction' : 'resetAllAction')}
          </Button>
        </div>
      }
    >
      {t('resetAllModalDescription')}
    </Modal>
  )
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
  wide = false,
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
  /** 位数较多的数值（如 token 上限）加宽输入框 */
  wide?: boolean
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
        className={clsx(styles.numberInput, wide && styles.numberInputWide)}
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
 * 内容安全审核：开启时请求携带 safety_check（high），关闭时不带该字段。
 * 启用「模型参数」页时放在该页，否则留在通用设置。
 */
const SafetyCheckSetting = () => {
  const t = useTranslate()
  const enabled = useSettings((state) => state.safetyCheckEnabled)
  return (
    <SettingCell
      label={t('settingsSafetyCheck')}
      description={t('settingsSafetyCheckDescription')}
      status={null}
      action={
        <LimitSwitch
          checked={enabled}
          label={t('settingsSafetyCheck')}
          onChange={setSafetyCheckEnabled}
        />
      }
    />
  )
}

/** 多行文本参数：开关 + 输入框，开关关闭时输入框只读但保留内容 */
const ParamsTextCell = ({
  label,
  description,
  placeholder,
  checked,
  disabled = false,
  value,
  onToggle,
  onChange,
}: {
  label: string
  description: string
  placeholder: string
  checked: boolean
  disabled?: boolean
  value: string
  onToggle: (checked: boolean) => void
  onChange: (value: string) => void
}) => (
  <div className={clsx(styles.cell, styles.paramsCell)}>
    <div className={styles.row}>
      <div className={styles.text}>
        <div className={styles.label}>{label}</div>
        <div className={styles.description}>{description}</div>
      </div>
      <LimitSwitch checked={checked} label={label} disabled={disabled} onChange={onToggle} />
    </div>
    <textarea
      aria-label={label}
      className={styles.paramsText}
      placeholder={placeholder}
      value={value}
      disabled={disabled || !checked}
      onChange={(event) => onChange(event.target.value)}
    />
  </div>
)

/**
 * 模型参数：采样参数已由模型谱接管，这里只留自定义提示词与提醒开关
 */
const ModelParamsSettings = () => {
  const t = useTranslate()
  const customPromptEnabled = useSettings((state) => state.customPromptEnabled)
  const customPrompt = useSettings((state) => state.customPrompt)
  const reminderTimeEnabled = useSettings((state) => state.reminderTimeEnabled)
  const reminderTimeMode = useSettings((state) => state.reminderTimeMode)
  const reminderLocationEnabled = useSettings((state) => state.reminderLocationEnabled)
  const reminderModelEnabled = useSettings((state) => state.reminderModelEnabled)
  const reminderUserEnabled = useSettings((state) => state.reminderUserEnabled)
  const userName = useSettings((state) => state.userName)
  const reminderBirthdayEnabled = useSettings((state) => state.reminderBirthdayEnabled)
  const userBirthday = useSettings((state) => state.userBirthday)
  const spectrumEnabled = useSettings((state) => state.spectrumEnabled)
  const claudeRoleplayEnabled = useSettings((state) => state.claudeRoleplayEnabled)
  return (
    <>
      <ParamsTextCell
        label={t('settingsCustomPrompt')}
        description={t('settingsCustomPromptDescription')}
        placeholder={t('settingsCustomPromptPlaceholder')}
        checked={customPromptEnabled}
        value={customPrompt}
        onToggle={setCustomPromptEnabled}
        onChange={setCustomPrompt}
      />
      {spectrumEnabled ? null : (
        <SettingCell
          label={t('settingsClaudeRoleplay')}
          description={t('settingsClaudeRoleplayDescription')}
          status={null}
          action={
            <LimitSwitch
              checked={claudeRoleplayEnabled}
              label={t('settingsClaudeRoleplay')}
              onChange={setClaudeRoleplayEnabled}
            />
          }
        />
      )}
      <SettingCell
        label={t('settingsReminderTime')}
        description={t('settingsReminderTimeDescription')}
        status={null}
        action={
          <div className={styles.limitControl}>
            <Select
              ariaLabel={t('settingsReminderTimeMode')}
              value={reminderTimeMode}
              disabled={!reminderTimeEnabled}
              options={[
                { value: 'date', label: t('settingsReminderDate') },
                { value: 'rough', label: t('settingsReminderRough') },
                { value: 'exact', label: t('settingsReminderExact') },
              ]}
              onChange={(value) => setReminderTimeMode(value as typeof reminderTimeMode)}
            />
            <LimitSwitch
              checked={reminderTimeEnabled}
              label={t('settingsReminderTime')}
              onChange={setReminderTimeEnabled}
            />
          </div>
        }
      />
      <SettingCell
        label={t('settingsReminderLocation')}
        description={t('settingsReminderLocationDescription')}
        status={null}
        action={
          <LimitSwitch
            checked={reminderLocationEnabled}
            label={t('settingsReminderLocation')}
            onChange={setReminderLocationEnabled}
          />
        }
      />
      <SettingCell
        label={t('settingsReminderModel')}
        description={t('settingsReminderModelDescription')}
        status={null}
        action={
          <LimitSwitch
            checked={reminderModelEnabled}
            label={t('settingsReminderModel')}
            onChange={setReminderModelEnabled}
          />
        }
      />
      <ParamsTextCell
        label={t('settingsReminderUser')}
        description={t('settingsReminderUserDescription')}
        placeholder={t('settingsReminderUserNamePlaceholder')}
        checked={reminderUserEnabled}
        value={userName}
        onToggle={setReminderUserEnabled}
        onChange={setUserName}
      />
      <SettingCell
        label={t('settingsReminderBirthday')}
        description={t('settingsReminderBirthdayDescription')}
        status={null}
        action={
          <div className={styles.limitControl}>
            <input
              className={styles.syncInput}
              aria-label={t('settingsReminderBirthday')}
              type="date"
              value={userBirthday}
              disabled={!reminderBirthdayEnabled}
              onChange={(event) => setUserBirthday(event.target.value)}
            />
            <LimitSwitch
              checked={reminderBirthdayEnabled}
              label={t('settingsReminderBirthday')}
              onChange={setReminderBirthdayEnabled}
            />
          </div>
        }
      />
    </>
  )
}

/** 连接信息输入：失焦或回车才写入，避免每敲一个字就触发一次同步 */
const SyncTextSetting = ({
  label,
  value,
  placeholder,
  secret = false,
  onCommit,
}: {
  label: string
  value: string
  placeholder?: string
  secret?: boolean
  onCommit: (value: string) => void
}) => {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const commit = () => {
    const next = text.trim()
    if (next !== value) {
      onCommit(next)
    }
  }
  return (
    <SettingCell
      label={label}
      status={null}
      action={
        <input
          className={styles.syncInput}
          aria-label={label}
          type={secret ? 'password' : 'text'}
          value={text}
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => setText(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              commit()
              event.currentTarget.blur()
            }
          }}
        />
      }
    />
  )
}

/** 协同存储：S3 兼容存储的连接信息、同步间隔与手动同步 */
const SyncSettings = () => {
  const t = useTranslate()
  const enabled = useSettings((state) => state.syncEnabled)
  const endpoint = useSettings((state) => state.syncEndpoint)
  const region = useSettings((state) => state.syncRegion)
  const bucket = useSettings((state) => state.syncBucket)
  const accessKey = useSettings((state) => state.syncAccessKey)
  const secretKey = useSettings((state) => state.syncSecretKey)
  const prefix = useSettings((state) => state.syncPrefix)
  const pathStyle = useSettings((state) => state.syncUsePathStyle)
  const interval = useSettings((state) => state.syncIntervalMinutes)
  const parallel = useSettings((state) => state.syncParallel)
  const concurrency = useSettings((state) => state.syncConcurrency)
  const turbo = useSettings((state) => state.syncTurbo)
  const turboConcurrency = useSettings((state) => state.syncTurboConcurrency)
  const restore = useSettings((state) => state.syncRestore)
  const settingsSync = useSettings((state) => state.syncSettings)
  const settingsSource = useSettings((state) => state.settingsSource)
  const debug = isDebugMode()
  const syncing = useSyncStatus((state) => state.syncing)
  const phase = useSyncStatus((state) => state.phase)
  const done = useSyncStatus((state) => state.done)
  const total = useSyncStatus((state) => state.total)
  const lastSyncAt = useSyncStatus((state) => state.lastSyncAt)
  const error = useSyncStatus((state) => state.error)
  const configured = Boolean(
    endpoint.trim() && bucket.trim() && accessKey.trim() && secretKey.trim()
  )
  const phaseLabel = (): string => {
    switch (phase) {
      case 'read':
        return t('settingsSyncPhaseRead', { done, total })
      case 'push':
        return t('settingsSyncPhasePush', { done, total })
      case 'files':
        return t('settingsSyncPhaseFiles', { done, total })
      case 'pull':
        return t('settingsSyncPhasePull', { done, total })
      case 'download':
        return t('settingsSyncPhaseDownload', { done, total })
      default:
        return t('settingsSyncRunning')
    }
  }
  const status = !configured
    ? t('settingsSyncIncomplete')
    : error
      ? t('settingsSyncError', { message: error })
      : syncing
        ? phaseLabel()
        : lastSyncAt
          ? t('settingsSyncLastAt', { time: new Date(lastSyncAt).toLocaleTimeString() })
          : t('settingsSyncNever')
  return (
    <>
      {enabled ? (
        <>
          <SyncTextSetting
            label={t('settingsSyncEndpoint')}
            value={endpoint}
            placeholder="https://s3.example.com"
            onCommit={setSyncEndpoint}
          />
          <SyncTextSetting
            label={t('settingsSyncRegion')}
            value={region}
            placeholder="us-east-1"
            onCommit={setSyncRegion}
          />
          <SyncTextSetting
            label={t('settingsSyncBucket')}
            value={bucket}
            placeholder="my-bucket"
            onCommit={setSyncBucket}
          />
          <SyncTextSetting
            label={t('settingsSyncAccessKey')}
            value={accessKey}
            onCommit={setSyncAccessKey}
          />
          <SyncTextSetting
            label={t('settingsSyncSecretKey')}
            value={secretKey}
            secret
            onCommit={setSyncSecretKey}
          />
          <SyncTextSetting
            label={t('settingsSyncPrefix')}
            value={prefix}
            placeholder="dschat/"
            onCommit={setSyncPrefix}
          />
          <SettingCell
            label={t('settingsSyncPathStyle')}
            description={t('settingsSyncPathStyleDescription')}
            status={null}
            action={
              <LimitSwitch
                checked={pathStyle}
                label={t('settingsSyncPathStyle')}
                onChange={setSyncUsePathStyle}
              />
            }
          />
          <SettingCell
            label={t('settingsSyncInterval')}
            status={null}
            action={
              <LimitNumberInput
                value={interval}
                min={1}
                max={60}
                unit={t('settingsSyncIntervalUnit')}
                label={t('settingsSyncInterval')}
                disabled={false}
                onChange={setSyncIntervalMinutes}
              />
            }
          />
          <SettingCell
            label={t('settingsSyncConcurrency')}
            description={t('settingsSyncConcurrencyDescription')}
            status={null}
            action={
              <div className={styles.limitControl}>
                <LimitSwitch
                  checked={parallel}
                  label={t('settingsSyncConcurrency')}
                  onChange={setSyncParallel}
                />
                <LimitNumberInput
                  value={concurrency}
                  min={1}
                  max={8}
                  unit={t('settingsSyncConcurrencyUnit')}
                  label={t('settingsSyncConcurrency')}
                  disabled={!parallel || turbo}
                  onChange={setSyncConcurrency}
                />
              </div>
            }
          />
          <SettingCell
            label={t('settingsSyncTurbo')}
            description={t('settingsSyncTurboDescription')}
            status={null}
            className={parallel ? undefined : styles.cellDisabled}
            action={
              <div className={styles.limitControl}>
                <LimitSwitch
                  checked={turbo}
                  label={t('settingsSyncTurbo')}
                  disabled={!parallel}
                  onChange={setSyncTurbo}
                />
                <Select
                  ariaLabel={t('settingsSyncTurbo')}
                  value={String(turboConcurrency)}
                  options={TURBO_CONCURRENCY.map((value) => ({
                    value: String(value),
                    label: String(value),
                  }))}
                  disabled={!parallel || !turbo}
                  onChange={(value) => setSyncTurboConcurrency(Number(value))}
                />
              </div>
            }
          />
          <SettingCell
            label={t('settingsSyncRestoreMode')}
            description={t('settingsSyncRestoreModeDescription')}
            status={null}
            action={
              <LimitSwitch
                checked={restore}
                label={t('settingsSyncRestoreMode')}
                onChange={setSyncRestore}
              />
            }
          />
          <SettingCell
            label={t('settingsSyncSettings')}
            description={t('settingsSyncSettingsDescription')}
            status={null}
            action={
              <LimitSwitch
                checked={settingsSync}
                label={t('settingsSyncSettings')}
                onChange={setSyncSettings}
              />
            }
          />
          <SettingCell
            label={t('settingsSyncSource')}
            description={t('settingsSyncSourceDescription')}
            status={null}
            action={
              <LimitSwitch
                checked={settingsSource}
                label={t('settingsSyncSource')}
                onChange={setSettingsSource}
              />
            }
          />
          {debug ? (
            <SettingCell
              label={t('settingsSyncRecover')}
              description={t('settingsSyncRecoverDescription')}
              status={null}
              action={
                <Button
                  variant="outlined"
                  size="m"
                  className={styles.cellButton}
                  disabled={!configured || syncing}
                  onClick={() => void recoverFromCloud()}
                >
                  {t('settingsSyncRecoverAction')}
                </Button>
              }
            />
          ) : null}
          <div className={styles.cell}>
            <div className={styles.row}>
              <div className={styles.text}>
                <div className={clsx(styles.description, error && styles.error)}>{status}</div>
                {syncing && total > 0 ? (
                  <div
                    className={styles.syncTrack}
                    role="progressbar"
                    aria-label={t('settingsSync')}
                    aria-valuemin={0}
                    aria-valuemax={total}
                    aria-valuenow={done}
                  >
                    <span style={{ width: `${total > 0 ? (done / total) * 100 : 0}%` }} />
                  </div>
                ) : null}
              </div>
              <Button
                variant="outlined"
                size="m"
                className={styles.cellButton}
                disabled={!configured || syncing}
                onClick={() => void syncNow()}
              >
                {t('settingsSyncNow')}
              </Button>
            </div>
          </div>
        </>
      ) : null}
    </>
  )
}

/** 单价输入：只收非负数，失焦后写回 */
const PriceInput = ({
  label,
  value,
  onChange,
}: {
  label: string
  value: number
  onChange: (value: number) => void
}) => (
  <input
    className={styles.syncInput}
    aria-label={label}
    placeholder={label}
    type="number"
    min={0}
    step="0.01"
    value={value}
    onChange={(event) => onChange(Math.max(0, Number(event.target.value) || 0))}
  />
)

/** 整行输入：标签在上、输入框占满宽度，长地址不会把标签挤成竖排 */
const SpectrumField = ({
  label,
  value,
  placeholder,
  secret = false,
  onCommit,
}: {
  label: string
  value: string
  placeholder?: string
  secret?: boolean
  onCommit: (value: string) => void
}) => {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const commit = () => {
    const next = text.trim()
    if (next !== value) {
      onCommit(next)
    }
  }
  return (
    <div className={styles.spectrumStack}>
      <span className={styles.spectrumStackLabel}>{label}</span>
      <input
        className={styles.spectrumField}
        aria-label={label}
        type={secret ? 'password' : 'text'}
        value={text}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            commit()
            event.currentTarget.blur()
          }
        }}
      />
    </div>
  )
}

/** 模型谱的二级页：模型（提供商源 + 模型）/ 语音 / 辅助模型 */
const SPECTRUM_TABS = ['models', 'search', 'speech', 'aux'] as const
type SpectrumTab = (typeof SPECTRUM_TABS)[number]

/** 模型谱接管子代理后的设置集：递归深度、存活时间与子代理模型 */
const SubagentSpectrumSettings = () => {
  const t = useTranslate()
  const depth = useSettings((state) => state.maxSubagentDepth)
  const lifeMode = useSettings((state) => state.subagentLifeMode)
  const lifeMinutes = useSettings((state) => state.subagentLifeMinutes)
  const modelMode = useSettings((state) => state.subagentModelMode)
  const modelId = useSettings((state) => state.subagentModelId)
  const models = useSpectrum((state) => state.models)
  return (
    <>
      <SettingCell
        label={t('settingsSubagentDepth')}
        description={t('settingsSubagentDepthDescription')}
        status={null}
        action={
          <Select
            ariaLabel={t('settingsSubagentDepth')}
            value={String(depth)}
            options={[1, 2, 3, 4].map((value) => ({
              value: String(value),
              label: `${t('settingsSubagentDepth')} ${value}`,
            }))}
            onChange={(value) => setMaxSubagentDepth(Number(value))}
          />
        }
      />
      <SettingCell
        label={t('settingsSubagentLife')}
        description={t('settingsSubagentLifeDescription')}
        status={null}
        action={
          <div className={styles.limitControl}>
            <Select
              ariaLabel={t('settingsSubagentLife')}
              value={lifeMode}
              options={[
                { value: 'fixed', label: t('settingsSubagentLifeFixed') },
                { value: 'ai', label: t('settingsSubagentLifeAi') },
              ]}
              onChange={(value) => setSubagentLifeMode(value === 'fixed' ? 'fixed' : 'ai')}
            />
            <input
              className={styles.syncInput}
              aria-label={t('settingsSubagentLife')}
              type="number"
              min={1}
              max={60}
              disabled={lifeMode === 'ai'}
              value={lifeMinutes}
              onChange={(event) => setSubagentLifeMinutes(Number(event.target.value) || 1)}
            />
            <span className={styles.spectrumStackLabel}>{t('settingsSubagentMinutes')}</span>
          </div>
        }
      />
      <SettingCell
        label={t('settingsSubagentModel')}
        description={t('settingsSubagentModelDescription')}
        status={null}
        action={
          <div className={styles.limitControl}>
            <Select
              ariaLabel={t('settingsSubagentModel')}
              value={modelMode}
              options={[
                { value: 'ai', label: t('settingsSubagentModelAi') },
                { value: 'fixed', label: t('settingsSubagentModelFixed') },
              ]}
              onChange={(value) => setSubagentModelMode(value === 'fixed' ? 'fixed' : 'ai')}
            />
            <Select
              ariaLabel={t('settingsSubagentModel')}
              value={modelId}
              disabled={modelMode === 'ai'}
              options={[
                { value: '', label: t('settingsSpectrumAuxNone') },
                ...models.map((model) => ({ value: model.id, label: model.name })),
              ]}
              onChange={setSubagentModelId}
            />
          </div>
        }
      />
    </>
  )
}

/** 设备审计：列出云端登记的设备，可凭管理密钥踢出；被踢设备下次同步立即自毁 */
const DeviceAudit = () => {
  const t = useTranslate()
  const adminKey = useSettings((state) => state.syncAdminKey)
  const [devices, setDevices] = useState<DeviceRecord[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const load = async () => {
    const config = syncConfig()
    if (!config) {
      setNotice(t('settingsDeviceNoConfig'))
      return
    }
    setBusy(true)
    try {
      setDevices((await readAudit(config)).devices)
      setNotice('')
    } catch {
      setNotice(t('settingsDeviceLoadFailed'))
    } finally {
      setBusy(false)
    }
  }
  const kick = async (target: string) => {
    const config = syncConfig()
    if (!config) {
      return
    }
    setBusy(true)
    try {
      const ok = await kickDevice(
        config,
        target,
        localStorage.getItem('chat-demo:sync-device') ?? '',
        adminKey
      )
      setNotice(ok ? t('settingsDeviceKicked') : t('settingsDeviceKeyInvalid'))
      if (ok) {
        await load()
      }
    } catch {
      setNotice(t('settingsDeviceLoadFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <SyncTextSetting
        label={t('settingsDeviceAdminKey')}
        value={adminKey}
        secret
        placeholder={t('settingsDeviceAdminKeyPlaceholder')}
        onCommit={(value) => {
          setSyncAdminKey(value)
          const config = syncConfig()
          if (config && value) {
            void saveAdminKey(config, value)
          }
        }}
      />
      <SettingCell
        label={t('settingsDeviceAudit')}
        description={notice || t('settingsDeviceAuditDescription')}
        status={null}
        action={
          <Button
            variant="outlined"
            size="m"
            className={styles.cellButton}
            disabled={busy}
            onClick={() => void load()}
          >
            {t('settingsDeviceRefresh')}
          </Button>
        }
      />
      {devices?.map((device) => (
        <SettingCell
          key={device.id}
          label={device.name}
          description={[device.platform, device.ip, new Date(device.lastSeenAt).toLocaleString()]
            .filter(Boolean)
            .join(' · ')}
          status={null}
          action={
            <Button
              variant="dangerOutlined"
              size="m"
              className={styles.cellButton}
              disabled={busy}
              onClick={() => void kick(device.id)}
            >
              {t('settingsDeviceKick')}
            </Button>
          }
        />
      ))}
    </>
  )
}

/** 模型配置里的草稿：字符串字段保留原样，保存时再校验 */
type ModelDraft = {
  name: string
  modelId: string
  capabilities: Capability[]
  maxThinking: ThinkingLevel
  contextSize: number
  maxOutput: number
  params: Record<string, ParamValue>
  extraText: string
  native: boolean
  safety: boolean
  pricing: ModelPricing
  /** 趣味项：以 Claude 的身份回答 */
  roleplay: boolean
}

const draftOf = (model: ModelConfig): ModelDraft => ({
  name: model.name,
  modelId: model.modelId,
  capabilities: model.capabilities,
  maxThinking: model.maxThinking,
  contextSize: model.contextSize,
  maxOutput: model.maxOutput,
  params: Object.fromEntries(Object.entries(model.params).filter(([key]) => PARAM_KEYS.has(key))),
  extraText: (() => {
    const extra = Object.fromEntries(
      Object.entries(model.params).filter(([key]) => !PARAM_KEYS.has(key))
    )
    return Object.keys(extra).length > 0 ? JSON.stringify(extra, null, 2) : ''
  })(),
  native: model.native,
  safety: model.safety,
  pricing: model.pricing,
  roleplay: model.roleplay === 'claude',
})

const CAPABILITY_LABELS: Record<Capability, TranslationKey> = {
  text: 'settingsSpectrumCapText',
  image: 'settingsSpectrumCapImage',
  audio: 'settingsSpectrumCapAudio',
  tools: 'settingsSpectrumCapTools',
}

const WINDOW_ISSUE_LABELS: Record<WindowIssue, TranslationKey> = {
  empty: 'settingsSpectrumPriceWindowEmpty',
  days: 'settingsSpectrumPriceWindowDaysRequired',
  invalid: 'settingsSpectrumPriceWindowInvalid',
  overlap: 'settingsSpectrumPriceWindowOverlap',
  gap: 'settingsSpectrumPriceWindowGap',
}

/** 时段默认每天生效；界面按周一到周日排列，值对应 Date.getDay() */
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6]
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0]

/** 适用星期选择：七个可切换的小圆角按钮 */
const WeekdayPicker = ({
  days,
  onChange,
}: {
  days: number[]
  onChange: (days: number[]) => void
}) => {
  const t = useTranslate()
  return (
    <div className={styles.spectrumFormRow}>
      <span className={styles.spectrumStackLabel}>{t('settingsSpectrumPriceWindowDays')}</span>
      <div className={styles.spectrumWeekdays}>
        {WEEKDAY_ORDER.map((day, position) => {
          const active = days.includes(day)
          const name = t('settingsSpectrumPriceWeekdayNames').split(',')[position]
          return (
            <button
              key={day}
              type="button"
              className={clsx(styles.spectrumWeekday, active && styles.spectrumWeekdayActive)}
              aria-pressed={active}
              aria-label={name}
              onClick={() =>
                onChange(
                  active
                    ? days.filter((entry) => entry !== day)
                    : [...days, day].sort((a, b) => a - b)
                )
              }
            >
              {name}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** 开始 / 结束时间输入 */
const TimeRangeFields = ({
  start,
  end,
  onChange,
}: {
  start: string
  end: string
  onChange: (change: { start?: string; end?: string }) => void
}) => {
  const t = useTranslate()
  return (
    <div className={styles.spectrumFormGrid}>
      <label className={styles.spectrumFormRow}>
        <span className={styles.spectrumStackLabel}>{t('settingsSpectrumPriceWindowStart')}</span>
        <input
          className={styles.spectrumField}
          type="time"
          aria-label={t('settingsSpectrumPriceWindowStart')}
          value={start}
          onChange={(event) => onChange({ start: event.target.value })}
        />
      </label>
      <label className={styles.spectrumFormRow}>
        <span className={styles.spectrumStackLabel}>{t('settingsSpectrumPriceWindowEnd')}</span>
        <input
          className={styles.spectrumField}
          type="time"
          aria-label={t('settingsSpectrumPriceWindowEnd')}
          value={end}
          onChange={(event) => onChange({ end: event.target.value })}
        />
      </label>
    </div>
  )
}

/** 一组单价：输入 / 输出，开启缓存价格时再加缓存输入 / 缓存输出 */
const RateFields = ({
  rate,
  cache,
  onChange,
}: {
  rate: PriceRate
  cache: boolean
  onChange: (rate: PriceRate) => void
}) => {
  const t = useTranslate()
  return (
    <>
      <div className={styles.spectrumFormGrid}>
        <label className={styles.spectrumFormRow}>
          <span className={styles.spectrumStackLabel}>{t('settingsSpectrumPriceInput')}</span>
          <PriceInput
            label={t('settingsSpectrumPriceInput')}
            value={rate.input}
            onChange={(input) => onChange({ ...rate, input })}
          />
        </label>
        <label className={styles.spectrumFormRow}>
          <span className={styles.spectrumStackLabel}>{t('settingsSpectrumPriceOutput')}</span>
          <PriceInput
            label={t('settingsSpectrumPriceOutput')}
            value={rate.output}
            onChange={(output) => onChange({ ...rate, output })}
          />
        </label>
      </div>
      {cache ? (
        <div className={styles.spectrumFormGrid}>
          <label className={styles.spectrumFormRow}>
            <span className={styles.spectrumStackLabel}>
              {t('settingsSpectrumPriceCacheInput')}
            </span>
            <PriceInput
              label={t('settingsSpectrumPriceCacheInput')}
              value={rate.cacheInput}
              onChange={(cacheInput) => onChange({ ...rate, cacheInput })}
            />
          </label>
          <label className={styles.spectrumFormRow}>
            <span className={styles.spectrumStackLabel}>
              {t('settingsSpectrumPriceCacheOutput')}
            </span>
            <PriceInput
              label={t('settingsSpectrumPriceCacheOutput')}
              value={rate.cacheOutput}
              onChange={(cacheOutput) => onChange({ ...rate, cacheOutput })}
            />
          </label>
        </div>
      ) : null}
    </>
  )
}

/** 上下文窗口按 1M / 128K 显示，避免一长串数字 */
const compactContext = (tokens: number): string => {
  if (tokens >= 1_000_000) {
    return `${Math.round(tokens / 100_000) / 10}M`
  }
  if (tokens >= 1000) {
    return `${Math.round(tokens / 1000)}K`
  }
  return String(tokens)
}

/** 能力徽章：只显示已勾选的能力；思考档位单独一枚 */
const ModelBadges = ({ model }: { model: ModelConfig }) => {
  const t = useTranslate()
  return (
    <div className={styles.spectrumBadges}>
      {CAPABILITY_ORDER.filter((capability) => model.capabilities.includes(capability)).map(
        (capability) => (
          <span
            key={capability}
            className={clsx(
              styles.spectrumBadge,
              capability === 'text' && styles.spectrumBadgeMuted
            )}
          >
            {t(CAPABILITY_LABELS[capability])}
          </span>
        )
      )}
      {model.maxThinking > 0 ? (
        <span className={styles.spectrumBadge}>
          {t('settingsSpectrumThinkingBadge', { level: model.maxThinking })}
        </span>
      ) : null}
      <span className={styles.spectrumBadge}>
        {model.contextSize > 0
          ? t('settingsSpectrumContextBadge', { tokens: compactContext(model.contextSize) })
          : t('settingsSpectrumContextUnknown')}
      </span>
      {model.maxOutput > 0 ? (
        <span className={styles.spectrumBadge}>
          {t('settingsSpectrumMaxOutputBadge', { tokens: compactContext(model.maxOutput) })}
        </span>
      ) : null}
    </div>
  )
}

/** 单个模型的配置弹层：能力、思考、上下文、请求体与用量模板 */
const SpectrumModelEditor = ({
  provider,
  model,
  onClose,
}: {
  provider: ProviderConfig
  model?: ModelConfig
  onClose: () => void
}) => {
  const t = useTranslate()
  const [draft, setDraft] = useState<ModelDraft>(() =>
    model
      ? draftOf(model)
      : {
          name: '',
          modelId: '',
          capabilities: ['text', 'tools'],
          maxThinking: DEFAULT_THINKING,
          contextSize: FALLBACK_CONTEXT,
          maxOutput: 0,
          params: {},
          extraText: '',
          native: provider.presetId === 'deepseek' && provider.protocol === 'anthropic',
          safety: false,
          pricing: emptyPricing(),
          roleplay: false,
        }
  )
  const [error, setError] = useState('')
  const [advanced, setAdvanced] = useState(false)
  const deepSeek = provider.presetId === 'deepseek'
  const patch = (next: Partial<ModelDraft>) => setDraft((current) => ({ ...current, ...next }))
  const toggle = (capability: Capability) => {
    if (capability === 'text') {
      return
    }
    patch({
      capabilities: draft.capabilities.includes(capability)
        ? draft.capabilities.filter((item) => item !== capability)
        : [...draft.capabilities, capability],
    })
  }
  const save = () => {
    const modelId = draft.modelId.trim()
    if (!modelId) {
      setError(t('settingsSpectrumModelIdRequired'))
      return
    }
    // 区间价时段必须完整覆盖全天且不重合，否则不通过
    if (draft.pricing.enabled && draft.pricing.mode === 'window') {
      const issue = checkWindows(draft.pricing.windows)
      if (issue) {
        setError(t(WINDOW_ISSUE_LABELS[issue]))
        return
      }
    }
    // 峰谷定价的每个峰时段都要勾星期且时间格式正确
    if (draft.pricing.enabled && draft.pricing.mode === 'peak') {
      const issue = checkPeaks(draft.pricing.peaks)
      if (issue) {
        setError(
          t(issue === 'days' ? 'settingsSpectrumPeakDaysRequired' : 'settingsSpectrumPeakInvalid')
        )
        return
      }
    }
    let extra: Record<string, ParamValue> = {}
    const extraText = draft.extraText.trim()
    if (extraText) {
      try {
        const parsed: unknown = JSON.parse(extraText)
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          throw new Error('not an object')
        }
        extra = parsed as Record<string, ParamValue>
      } catch {
        setError(t('settingsSpectrumParamsInvalid'))
        return
      }
    }
    const params = { ...draft.params, ...extra }
    const id = model?.id ?? addModel(provider.id, modelId, draft.name)
    updateModel(id, {
      name: draft.name.trim() || modelId,
      capabilities: draft.capabilities,
      maxThinking: draft.maxThinking,
      contextSize: draft.contextSize > 0 ? Math.round(draft.contextSize) : FALLBACK_CONTEXT,
      maxOutput: Math.max(0, Math.round(draft.maxOutput)),
      params,
      native: draft.native,
      safety: draft.safety,
      pricing: draft.pricing,
      roleplay: draft.roleplay ? 'claude' : undefined,
    })
    onClose()
  }
  return (
    <Modal
      title={model ? t('settingsSpectrumModelConfigTitle') : t('settingsSpectrumCustomModel')}
      closable
      className={styles.spectrumDialog}
      mainClassName={styles.spectrumDialogMain}
      onClose={onClose}
      footer={
        <>
          <Button variant="outlined" size="m" className={styles.cellButton} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" size="m" className={styles.cellButton} onClick={save}>
            {t('settingsSpectrumSave')}
          </Button>
        </>
      }
    >
      <label className={styles.spectrumFormRow}>
        <span className={styles.spectrumStackLabel}>{t('settingsSpectrumModelName')}</span>
        <input
          className={styles.spectrumField}
          value={draft.name}
          placeholder={draft.modelId || t('settingsSpectrumModelName')}
          onChange={(event) => patch({ name: event.target.value })}
        />
      </label>
      <label className={styles.spectrumFormRow}>
        <span className={styles.spectrumStackLabel}>{t('settingsSpectrumModelId')}</span>
        <input
          className={styles.spectrumField}
          value={draft.modelId}
          placeholder="gpt-4.1-mini"
          spellCheck={false}
          disabled={Boolean(model)}
          onChange={(event) => patch({ modelId: event.target.value })}
        />
      </label>
      <div className={styles.spectrumFormRow}>
        <span className={styles.spectrumStackLabel}>{t('settingsSpectrumCapabilities')}</span>
        <div className={styles.spectrumChips}>
          {CAPABILITY_ORDER.map((capability) => {
            const active = draft.capabilities.includes(capability)
            return (
              <button
                key={capability}
                type="button"
                aria-pressed={active}
                disabled={capability === 'text'}
                className={clsx(styles.spectrumChip, active && styles.spectrumChipActive)}
                onClick={() => toggle(capability)}
              >
                {t(CAPABILITY_LABELS[capability])}
              </button>
            )
          })}
        </div>
      </div>
      <div className={styles.spectrumFormGrid}>
        <label className={styles.spectrumFormRow}>
          <span className={styles.spectrumStackLabel}>{t('settingsSpectrumThinking')}</span>
          <Select
            ariaLabel={t('settingsSpectrumThinking')}
            value={String(draft.maxThinking)}
            options={[
              { value: '0', label: t('settingsSpectrumThinkingOff') },
              { value: '1', label: t('settingsSpectrumThinkingLow') },
              { value: '2', label: t('settingsSpectrumThinkingHigh') },
              { value: '3', label: t('settingsSpectrumThinkingMax') },
            ]}
            onChange={(value) => patch({ maxThinking: Number(value) as ThinkingLevel })}
          />
        </label>
        <label className={styles.spectrumFormRow}>
          <span className={styles.spectrumStackLabel}>{t('settingsSpectrumContext')}</span>
          <input
            className={styles.spectrumField}
            type="number"
            min={0}
            value={draft.contextSize}
            onChange={(event) => patch({ contextSize: Number(event.target.value) || 0 })}
          />
        </label>
        <label className={styles.spectrumFormRow}>
          <span className={styles.spectrumStackLabel}>{t('settingsSpectrumMaxOutput')}</span>
          <input
            className={styles.spectrumField}
            type="number"
            min={0}
            value={draft.maxOutput}
            onChange={(event) => patch({ maxOutput: Number(event.target.value) || 0 })}
          />
        </label>
      </div>
      <p className={styles.spectrumHint}>{t('settingsSpectrumDefaultsHint')}</p>
      <div className={styles.spectrumSectionLabel}>{t('settingsSpectrumModelParams')}</div>
      <div className={styles.spectrumFormGrid}>
        {paramFields(provider.protocol, draft.maxThinking > 0).map((field) =>
          field.kind === 'select' ? (
            <label key={field.key} className={styles.spectrumFormRow}>
              <span className={styles.spectrumStackLabel}>{field.label}</span>
              <Select
                ariaLabel={field.label}
                value={String(draft.params[field.key] ?? '')}
                options={[
                  { value: '', label: t('settingsSpectrumParamDefault') },
                  ...(field.options ?? []),
                ]}
                onChange={(value) =>
                  patch({
                    params: Object.fromEntries(
                      Object.entries({ ...draft.params, [field.key]: value }).filter(
                        ([key, item]) => key !== field.key || item !== ''
                      )
                    ) as Record<string, ParamValue>,
                  })
                }
              />
            </label>
          ) : (
            <label key={field.key} className={styles.spectrumFormRow}>
              <span className={styles.spectrumStackLabel}>{field.label}</span>
              <input
                className={styles.spectrumField}
                type="number"
                min={field.min}
                max={field.max}
                step={field.step}
                value={
                  typeof draft.params[field.key] === 'number'
                    ? (draft.params[field.key] as number)
                    : ''
                }
                placeholder={t('settingsSpectrumParamDefault')}
                onChange={(event) => {
                  const raw = event.target.value
                  if (raw === '') {
                    patch({
                      params: Object.fromEntries(
                        Object.entries(draft.params).filter(([key]) => key !== field.key)
                      ) as Record<string, ParamValue>,
                    })
                  } else {
                    patch({ params: { ...draft.params, [field.key]: Number(raw) } })
                  }
                }}
              />
            </label>
          )
        )}
      </div>
      <Button
        variant="outlined"
        size="m"
        className={styles.cellButton}
        onClick={() => setAdvanced((open) => !open)}
      >
        {advanced ? t('settingsSpectrumAdvancedHide') : t('settingsSpectrumAdvanced')}
      </Button>
      {advanced ? (
        <>
          <label className={styles.spectrumFormRow}>
            <span className={styles.spectrumStackLabel}>{t('settingsSpectrumExtraParams')}</span>
            <textarea
              className={styles.spectrumTextarea}
              value={draft.extraText}
              placeholder={'{\n  "top_k": 40\n}'}
              spellCheck={false}
              rows={3}
              onChange={(event) => patch({ extraText: event.target.value })}
            />
            <span className={styles.spectrumHint}>{t('settingsSpectrumParamsDescription')}</span>
          </label>
          {deepSeek ? (
            <>
              <SettingCell
                label={t('settingsSpectrumNative')}
                description={t('settingsSpectrumNativeDescription')}
                status={null}
                action={
                  <LimitSwitch
                    checked={draft.native}
                    label={t('settingsSpectrumNative')}
                    onChange={(native) => patch({ native })}
                  />
                }
              />
              {provider.protocol === 'anthropic' ? (
                <SettingCell
                  label={t('settingsClaudeRoleplay')}
                  description={t('settingsClaudeRoleplayDescription')}
                  status={null}
                  action={
                    <LimitSwitch
                      checked={draft.roleplay}
                      label={t('settingsClaudeRoleplay')}
                      onChange={(roleplay) => patch({ roleplay })}
                    />
                  }
                />
              ) : null}
              <SettingCell
                label={t('settingsSpectrumSafety')}
                description={t('settingsSpectrumSafetyDescription')}
                status={null}
                action={
                  <LimitSwitch
                    checked={draft.safety}
                    label={t('settingsSpectrumSafety')}
                    disabled={!draft.native}
                    onChange={(safety) => patch({ safety })}
                  />
                }
              />
            </>
          ) : null}
          <SettingCell
            label={t('settingsSpectrumPricing')}
            description={t('settingsSpectrumPricingDescription')}
            status={null}
            action={
              <LimitSwitch
                checked={draft.pricing.enabled}
                label={t('settingsSpectrumPricing')}
                onChange={(enabled) => patch({ pricing: { ...draft.pricing, enabled } })}
              />
            }
          />
          {draft.pricing.enabled ? (
            <>
              <SettingCell
                label={t('settingsSpectrumPriceMode')}
                description={t('settingsSpectrumPriceModeHint')}
                status={null}
                action={
                  <Select
                    ariaLabel={t('settingsSpectrumPriceMode')}
                    value={draft.pricing.mode}
                    options={[
                      { value: 'flat', label: t('settingsSpectrumPriceModeFlat') },
                      { value: 'window', label: t('settingsSpectrumPriceModeWindow') },
                      { value: 'peak', label: t('settingsSpectrumPriceModePeak') },
                    ]}
                    onChange={(value) =>
                      patch({
                        pricing: {
                          ...draft.pricing,
                          mode: value === 'window' ? 'window' : value === 'peak' ? 'peak' : 'flat',
                        },
                      })
                    }
                  />
                }
              />
              {draft.pricing.mode === 'flat' ? (
                <div className={styles.spectrumFormGrid}>
                  <label className={styles.spectrumFormRow}>
                    <span className={styles.spectrumStackLabel}>
                      {t('settingsSpectrumPriceInput')}
                    </span>
                    <PriceInput
                      label={t('settingsSpectrumPriceInput')}
                      value={draft.pricing.input}
                      onChange={(input) => patch({ pricing: { ...draft.pricing, input } })}
                    />
                  </label>
                  <label className={styles.spectrumFormRow}>
                    <span className={styles.spectrumStackLabel}>
                      {t('settingsSpectrumPriceOutput')}
                    </span>
                    <PriceInput
                      label={t('settingsSpectrumPriceOutput')}
                      value={draft.pricing.output}
                      onChange={(output) => patch({ pricing: { ...draft.pricing, output } })}
                    />
                  </label>
                </div>
              ) : null}
              <SettingCell
                label={t('settingsSpectrumPriceCache')}
                description={t('settingsSpectrumPriceCacheDescription')}
                status={null}
                action={
                  <LimitSwitch
                    checked={draft.pricing.cache}
                    label={t('settingsSpectrumPriceCache')}
                    onChange={(cache) => patch({ pricing: { ...draft.pricing, cache } })}
                  />
                }
              />
              {draft.pricing.mode === 'flat' && draft.pricing.cache ? (
                <div className={styles.spectrumFormGrid}>
                  <label className={styles.spectrumFormRow}>
                    <span className={styles.spectrumStackLabel}>
                      {t('settingsSpectrumPriceCacheInput')}
                    </span>
                    <PriceInput
                      label={t('settingsSpectrumPriceCacheInput')}
                      value={draft.pricing.cacheInput}
                      onChange={(cacheInput) =>
                        patch({ pricing: { ...draft.pricing, cacheInput } })
                      }
                    />
                  </label>
                  <label className={styles.spectrumFormRow}>
                    <span className={styles.spectrumStackLabel}>
                      {t('settingsSpectrumPriceCacheOutput')}
                    </span>
                    <PriceInput
                      label={t('settingsSpectrumPriceCacheOutput')}
                      value={draft.pricing.cacheOutput}
                      onChange={(cacheOutput) =>
                        patch({ pricing: { ...draft.pricing, cacheOutput } })
                      }
                    />
                  </label>
                </div>
              ) : null}
              <div className={styles.spectrumFormGrid}>
                <label className={styles.spectrumFormRow}>
                  <span className={styles.spectrumStackLabel}>
                    {t('settingsSpectrumPriceUnit')}
                  </span>
                  <Select
                    ariaLabel={t('settingsSpectrumPriceUnit')}
                    value={draft.pricing.unit}
                    options={[
                      { value: 'per-1m', label: t('settingsSpectrumPriceUnitMillion') },
                      { value: 'per-1k', label: t('settingsSpectrumPriceUnitThousand') },
                    ]}
                    onChange={(value) =>
                      patch({
                        pricing: {
                          ...draft.pricing,
                          unit: value === 'per-1k' ? 'per-1k' : 'per-1m',
                        },
                      })
                    }
                  />
                </label>
                <label className={styles.spectrumFormRow}>
                  <span className={styles.spectrumStackLabel}>
                    {t('settingsSpectrumPriceCurrency')}
                  </span>
                  <Select
                    ariaLabel={t('settingsSpectrumPriceCurrency')}
                    value={draft.pricing.currency}
                    options={[
                      { value: 'CNY', label: 'CNY' },
                      { value: 'USD', label: 'USD' },
                    ]}
                    onChange={(value) =>
                      patch({
                        pricing: { ...draft.pricing, currency: value === 'USD' ? 'USD' : 'CNY' },
                      })
                    }
                  />
                </label>
              </div>
              {draft.pricing.mode === 'window' ? (
                <>
                  <p className={styles.spectrumHint}>{t('settingsSpectrumPriceWindowHint')}</p>
                  {draft.pricing.windows.map((item, index) => {
                    const patchWindow = (change: Partial<PriceWindow>) =>
                      patch({
                        pricing: {
                          ...draft.pricing,
                          windows: draft.pricing.windows.map((entry, position) =>
                            position === index ? { ...entry, ...change } : entry
                          ),
                        },
                      })
                    return (
                      <div
                        key={index}
                        className={clsx(styles.spectrumGroup, styles.spectrumWindow)}
                      >
                        <TimeRangeFields start={item.start} end={item.end} onChange={patchWindow} />
                        <WeekdayPicker
                          days={item.days}
                          onChange={(days) => patchWindow({ days })}
                        />
                        <div className={styles.spectrumFormGrid}>
                          <label className={styles.spectrumFormRow}>
                            <span className={styles.spectrumStackLabel}>
                              {t('settingsSpectrumPriceInput')}
                            </span>
                            <PriceInput
                              label={t('settingsSpectrumPriceInput')}
                              value={item.input}
                              onChange={(input) => patchWindow({ input })}
                            />
                          </label>
                          <label className={styles.spectrumFormRow}>
                            <span className={styles.spectrumStackLabel}>
                              {t('settingsSpectrumPriceOutput')}
                            </span>
                            <PriceInput
                              label={t('settingsSpectrumPriceOutput')}
                              value={item.output}
                              onChange={(output) => patchWindow({ output })}
                            />
                          </label>
                        </div>
                        {draft.pricing.cache ? (
                          <div className={styles.spectrumFormGrid}>
                            <label className={styles.spectrumFormRow}>
                              <span className={styles.spectrumStackLabel}>
                                {t('settingsSpectrumPriceCacheInput')}
                              </span>
                              <PriceInput
                                label={t('settingsSpectrumPriceCacheInput')}
                                value={item.cacheInput}
                                onChange={(cacheInput) => patchWindow({ cacheInput })}
                              />
                            </label>
                            <label className={styles.spectrumFormRow}>
                              <span className={styles.spectrumStackLabel}>
                                {t('settingsSpectrumPriceCacheOutput')}
                              </span>
                              <PriceInput
                                label={t('settingsSpectrumPriceCacheOutput')}
                                value={item.cacheOutput}
                                onChange={(cacheOutput) => patchWindow({ cacheOutput })}
                              />
                            </label>
                          </div>
                        ) : null}
                        <Button
                          variant="dangerOutlined"
                          size="s"
                          className={styles.cellButton}
                          onClick={() =>
                            patch({
                              pricing: {
                                ...draft.pricing,
                                windows: draft.pricing.windows.filter(
                                  (_, position) => position !== index
                                ),
                              },
                            })
                          }
                        >
                          {t('settingsSpectrumPriceWindowRemove')}
                        </Button>
                      </div>
                    )
                  })}
                  <Button
                    variant="outlined"
                    size="s"
                    className={clsx(styles.cellButton, styles.spectrumWindowAdd)}
                    onClick={() =>
                      patch({
                        pricing: {
                          ...draft.pricing,
                          windows: [
                            ...draft.pricing.windows,
                            {
                              days: [...ALL_DAYS],
                              start: '00:00',
                              end: '08:00',
                              input: draft.pricing.input,
                              output: draft.pricing.output,
                              cacheInput: draft.pricing.cacheInput,
                              cacheOutput: draft.pricing.cacheOutput,
                            },
                          ],
                        },
                      })
                    }
                  >
                    {t('settingsSpectrumPriceWindowAdd')}
                  </Button>
                </>
              ) : null}
              {draft.pricing.mode === 'peak' ? (
                <>
                  <p className={styles.spectrumHint}>{t('settingsSpectrumPeakHint')}</p>
                  <div className={styles.spectrumRateTitle}>{t('settingsSpectrumPeakPrice')}</div>
                  <RateFields
                    rate={draft.pricing.peak}
                    cache={draft.pricing.cache}
                    onChange={(peak) => patch({ pricing: { ...draft.pricing, peak } })}
                  />
                  <div className={styles.spectrumRateTitle}>{t('settingsSpectrumValleyPrice')}</div>
                  <RateFields
                    rate={draft.pricing.valley}
                    cache={draft.pricing.cache}
                    onChange={(valley) => patch({ pricing: { ...draft.pricing, valley } })}
                  />
                  {draft.pricing.peaks.map((item, index) => {
                    const patchPeak = (change: Partial<PeakRule>) =>
                      patch({
                        pricing: {
                          ...draft.pricing,
                          peaks: draft.pricing.peaks.map((entry, position) =>
                            position === index ? { ...entry, ...change } : entry
                          ),
                        },
                      })
                    return (
                      <div
                        key={index}
                        className={clsx(styles.spectrumGroup, styles.spectrumWindow)}
                      >
                        <TimeRangeFields start={item.start} end={item.end} onChange={patchPeak} />
                        <WeekdayPicker days={item.days} onChange={(days) => patchPeak({ days })} />
                        <Button
                          variant="dangerOutlined"
                          size="s"
                          className={styles.cellButton}
                          onClick={() =>
                            patch({
                              pricing: {
                                ...draft.pricing,
                                peaks: draft.pricing.peaks.filter(
                                  (_, position) => position !== index
                                ),
                              },
                            })
                          }
                        >
                          {t('settingsSpectrumPeakRemove')}
                        </Button>
                      </div>
                    )
                  })}
                  <Button
                    variant="outlined"
                    size="s"
                    className={clsx(styles.cellButton, styles.spectrumWindowAdd)}
                    onClick={() =>
                      patch({
                        pricing: {
                          ...draft.pricing,
                          peaks: [
                            ...draft.pricing.peaks,
                            { days: [...ALL_DAYS], start: '00:00', end: '08:00' },
                          ],
                        },
                      })
                    }
                  >
                    {t('settingsSpectrumPeakAdd')}
                  </Button>
                </>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
      {error ? <p className={styles.error}>{error}</p> : null}
    </Modal>
  )
}

/** 提供商图标：内置 SVG 直接内联，未收录的用首字占位 */
const ProviderIcon = ({ presetId, fallback }: { presetId?: string; fallback: string }) => {
  const svg = presetId ? PROVIDER_ICONS[presetId] : undefined
  if (!svg) {
    return <span className={styles.spectrumProviderIconFallback}>{fallback.slice(0, 1)}</span>
  }
  return (
    <span
      className={styles.spectrumProviderIcon}
      aria-hidden
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}

/** 协议在界面上的叫法，普通用户不需要看到适配器类型名 */
const PROTOCOL_LABELS: Record<ProviderConfig['protocol'], TranslationKey> = {
  anthropic: 'settingsSpectrumProtocolAnthropic',
  'openai-chat': 'settingsSpectrumProtocolOpenai',
  'openai-responses': 'settingsSpectrumProtocolResponses',
  gemini: 'settingsSpectrumProtocolGemini',
}

const BILLING_LABELS: Record<BillingMode, TranslationKey> = {
  usage: 'settingsSpectrumBillingUsage',
  package: 'settingsSpectrumBillingPackage',
}

/** 新增提供商：先选类型，再填名称、地址与密钥 */
const SpectrumProviderDialog = ({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: (id: string) => void
}) => {
  const t = useTranslate()
  const [preset, setPreset] = useState<ProviderPreset | 'custom' | null>(null)
  const [query, setQuery] = useState('')
  const [name, setName] = useState('')
  const [protocol, setProtocol] = useState<ProviderConfig['protocol']>('openai-chat')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [billing, setBilling] = useState<BillingMode>('usage')
  const pick = (choice: ProviderPreset | 'custom') => {
    setPreset(choice)
    if (choice === 'custom') {
      setName(t('settingsSpectrumCustomProvider'))
      setProtocol('openai-chat')
      setBaseUrl('')
      setBilling('usage')
    } else {
      setName(choice.name)
      setProtocol(choice.protocol)
      setBaseUrl(choice.baseUrl)
      // 资源包预设自带计价模式，按量预设保持按量
      setBilling(choice.billing ?? 'usage')
    }
  }
  const keyword = query.trim().toLowerCase()
  const presets = PROVIDER_PRESETS.filter(
    (item) =>
      !keyword || item.name.toLowerCase().includes(keyword) || item.presetId.includes(keyword)
  )
  const save = () => {
    const id = addProvider({
      ...(preset && preset !== 'custom' ? { presetId: preset.presetId } : {}),
      name: name.trim() || t('settingsSpectrumCustomProvider'),
      protocol,
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim(),
      billing,
    })
    onCreated(id)
    onClose()
  }
  return (
    <Modal
      title={t('settingsSpectrumNewProvider')}
      closable
      className={styles.spectrumDialog}
      mainClassName={styles.spectrumDialogMain}
      onClose={onClose}
      footer={
        preset ? (
          <>
            <Button
              variant="outlined"
              size="m"
              className={styles.cellButton}
              onClick={() => setPreset(null)}
            >
              {t('settingsSpectrumBack')}
            </Button>
            <Button variant="primary" size="m" className={styles.cellButton} onClick={save}>
              {t('settingsSpectrumSave')}
            </Button>
          </>
        ) : undefined
      }
    >
      {preset === null ? (
        <>
          <input
            className={styles.spectrumField}
            value={query}
            placeholder={t('settingsSpectrumSearchProvider')}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className={styles.spectrumProviderGrid}>
            {presets.map((item) => (
              <button
                key={item.presetId}
                type="button"
                className={styles.spectrumProviderOption}
                onClick={() => pick(item)}
              >
                <ProviderIcon presetId={item.presetId} fallback={item.name} />
                <span className={styles.spectrumProviderOptionText}>
                  <span className={styles.spectrumProviderOptionName}>{item.name}</span>
                  <span className={styles.spectrumProviderOptionMeta}>
                    {t(PROTOCOL_LABELS[item.protocol])}
                    {item.billing === 'package' ? ` · ${t(BILLING_LABELS.package)}` : ''}
                  </span>
                </span>
              </button>
            ))}
            <button
              type="button"
              className={styles.spectrumProviderOption}
              onClick={() => pick('custom')}
            >
              <span className={styles.spectrumProviderIconFallback}>+</span>
              <span className={styles.spectrumProviderOptionText}>
                <span className={styles.spectrumProviderOptionName}>
                  {t('settingsSpectrumCustomProvider')}
                </span>
                <span className={styles.spectrumProviderOptionMeta}>
                  {t('settingsSpectrumCustomProviderHint')}
                </span>
              </span>
            </button>
          </div>
        </>
      ) : (
        <>
          <label className={styles.spectrumFormRow}>
            <span className={styles.spectrumStackLabel}>{t('settingsSpectrumProviderName')}</span>
            <input
              className={styles.spectrumField}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className={styles.spectrumFormRow}>
            <span className={styles.spectrumStackLabel}>{t('settingsSpectrumProtocol')}</span>
            <Select
              ariaLabel={t('settingsSpectrumProtocol')}
              value={protocol}
              options={PROTOCOLS.map((item) => ({
                value: item,
                label: t(PROTOCOL_LABELS[item]),
              }))}
              onChange={setProtocol}
            />
          </label>
          <label className={styles.spectrumFormRow}>
            <span className={styles.spectrumStackLabel}>{t('settingsSpectrumBilling')}</span>
            <Select
              ariaLabel={t('settingsSpectrumBilling')}
              value={billing}
              options={BILLING_MODES.map((item) => ({
                value: item,
                label: t(BILLING_LABELS[item]),
              }))}
              onChange={(value) => setBilling(value as BillingMode)}
            />
            {billing !== 'usage' ? (
              <span className={styles.spectrumHint}>{t('settingsSpectrumBillingHint')}</span>
            ) : null}
          </label>
          <label className={styles.spectrumFormRow}>
            <span className={styles.spectrumStackLabel}>{t('settingsSpectrumBaseUrl')}</span>
            <input
              className={styles.spectrumField}
              value={baseUrl}
              placeholder="https://api.openai.com/v1"
              spellCheck={false}
              onChange={(event) => setBaseUrl(event.target.value)}
            />
          </label>
          <label className={styles.spectrumFormRow}>
            <span className={styles.spectrumStackLabel}>{t('settingsSpectrumApiKey')}</span>
            <input
              className={styles.spectrumField}
              type="password"
              value={apiKey}
              autoComplete="off"
              placeholder={
                preset !== 'custom' && !providerNeedsKey(preset)
                  ? t('settingsSpectrumApiKeyOptional')
                  : undefined
              }
              onChange={(event) => setApiKey(event.target.value)}
            />
          </label>
        </>
      )}
    </Modal>
  )
}

/** 本机服务被自己的跨域策略挡下：Ollama 默认只放行 localhost 来源 */
const isLocalForbidden = (error: unknown, provider: ProviderConfig): boolean =>
  !providerNeedsKey(provider) && (error as { status?: number } | null)?.status === 403

/** 提供商源：左边选源，右边管模型；配置源时展开地址、密钥与超时 */
const SpectrumModels = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const providers = useSpectrum((state) => state.providers)
  const models = useSpectrum((state) => state.models)
  const activeId = useSpectrum((state) => state.activeModelId)
  const [selectedId, setSelectedId] = useState('')
  const [providerDialog, setProviderDialog] = useState(false)
  const [autoFetchId, setAutoFetchId] = useState('')
  const [search, setSearch] = useState('')
  const [sourceOpen, setSourceOpen] = useState(false)
  const [fetched, setFetched] = useState<RemoteModel[]>([])
  const [fetching, setFetching] = useState(false)
  const [editing, setEditing] = useState<ModelConfig | null>(null)
  const [creating, setCreating] = useState(false)
  const [testingId, setTestingId] = useState('')

  useEffect(() => {
    seedSpectrum()
  }, [])

  const current = providers.find((item) => item.id === selectedId) ?? providers[0]
  const providerModels = models.filter((model) => model.providerId === current?.id)
  const query = search.trim().toLowerCase()
  const visibleModels = providerModels.filter(
    (model) =>
      !query ||
      model.name.toLowerCase().includes(query) ||
      model.modelId.toLowerCase().includes(query)
  )
  const configured = new Set(providerModels.map((model) => model.modelId))
  // 可用池只由「拉取结果 - 已配置」推导：删掉模型后会自动回到这里
  const availableModels = fetched.filter(
    (item) => !configured.has(item.id) && (!query || item.id.toLowerCase().includes(query))
  )
  const key = current ? readProviderKey(current.id) : ''

  // 切换提供商时清掉上一条源的拉取结果，避免把别的源模型加进来
  useEffect(() => {
    setFetched([])
    setSearch('')
    setSourceOpen(false)
  }, [current?.id])

  const fetchModelsFor = async (provider: ProviderConfig) => {
    const apiKey = readProviderKey(provider.id)
    if (!provider.baseUrl || (providerNeedsKey(provider) && !apiKey)) {
      showToast(t('settingsSpectrumNeedSource'))
      return
    }
    setFetching(true)
    try {
      const list = await fetchProviderModels(provider, apiKey)
      setFetched(list)
      showToast(t('settingsSpectrumFetched', { count: list.length }))
    } catch (error) {
      showToast(
        isLocalForbidden(error, provider)
          ? t('settingsSpectrumLocalForbidden', { origin: window.location.origin })
          : error instanceof ModelsUnsupportedError
            ? t('settingsSpectrumFetchUnsupported')
            : t('settingsSpectrumFetchFailedWithMessage', {
                message: error instanceof Error ? error.message : String(error),
              })
      )
    } finally {
      setFetching(false)
    }
  }
  const fetchModels = () => (current ? fetchModelsFor(current) : undefined)
  const fetchRef = useRef(fetchModelsFor)
  fetchRef.current = fetchModelsFor
  // 新增提供商后自动拉一次列表，接着就能挑模型
  useEffect(() => {
    if (!autoFetchId) {
      return
    }
    const target = providers.find((item) => item.id === autoFetchId)
    setAutoFetchId('')
    if (target) {
      fetchRef.current(target)
    }
  }, [autoFetchId, providers])
  const test = async (model: ModelConfig) => {
    if (!current) {
      return
    }
    setTestingId(model.id)
    try {
      const ms = await testModel(model, current, key)
      showToast(t('settingsSpectrumTestOk', { ms }))
    } catch (error) {
      showToast(
        isLocalForbidden(error, current)
          ? t('settingsSpectrumLocalForbidden', { origin: window.location.origin })
          : t('settingsSpectrumTestFailedWithMessage', {
              message: error instanceof Error ? error.message : String(error),
            })
      )
    } finally {
      setTestingId('')
    }
  }

  return (
    <div className={styles.spectrumLayout}>
      <aside className={styles.spectrumSources}>
        <div className={styles.spectrumSourcesHead}>
          <span className={styles.spectrumSectionTitle}>{t('settingsSpectrumSource')}</span>
          <Button
            variant="outlined"
            size="m"
            className={styles.cellButton}
            onClick={() => setProviderDialog(true)}
          >
            {t('settingsSpectrumAddProvider')}
          </Button>
        </div>
        {providers.length === 0 ? (
          <p className={styles.description}>{t('settingsSpectrumEmpty')}</p>
        ) : isMobile ? (
          <Select
            ariaLabel={t('settingsSpectrumSource')}
            value={current?.id ?? ''}
            options={providers.map((provider) => ({ value: provider.id, label: provider.name }))}
            onChange={setSelectedId}
          />
        ) : null}
        {isMobile ? null : (
          <div className={styles.spectrumSourceList}>
            {providers.map((provider) => {
              const count = models.filter((model) => model.providerId === provider.id).length
              return (
                <button
                  key={provider.id}
                  type="button"
                  className={clsx(
                    styles.spectrumSourceItem,
                    provider.id === current?.id && styles.spectrumSourceItemActive
                  )}
                  onClick={() => setSelectedId(provider.id)}
                >
                  <ProviderIcon presetId={provider.presetId} fallback={provider.name} />
                  <span className={styles.spectrumSourceText}>
                    <span className={styles.spectrumSourceName}>{provider.name}</span>
                    <span className={styles.spectrumSourceUrl}>{provider.baseUrl || '—'}</span>
                    <span className={styles.spectrumSourceMeta}>
                      {t(PROTOCOL_LABELS[provider.protocol])} ·{' '}
                      {t('settingsSpectrumModelCount', { count })}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </aside>
      <section className={styles.spectrumMain}>
        {current ? (
          <>
            <div className={styles.spectrumMainHead}>
              <div>
                <div className={styles.spectrumSectionTitle}>{current.name}</div>
                <div className={styles.spectrumSourceUrl}>{current.baseUrl || '—'}</div>
              </div>
              <div className={styles.limitControl}>
                <Button
                  variant="outlined"
                  size="m"
                  className={styles.cellButton}
                  onClick={() => setSourceOpen((open) => !open)}
                >
                  {sourceOpen ? t('settingsSpectrumCloseSource') : t('settingsSpectrumEditSource')}
                </Button>
                <Button
                  variant="dangerOutlined"
                  size="m"
                  className={styles.cellButton}
                  onClick={() => removeProvider(current.id)}
                >
                  {t('settingsSpectrumRemove')}
                </Button>
              </div>
            </div>
            {providerNeedsKey(current) ? null : (
              <div className={styles.spectrumNotice} role="note">
                <div className={styles.spectrumNoticeTitle}>{t('settingsSpectrumLocalTitle')}</div>
                <div>{t('settingsSpectrumLocalBanner')}</div>
                <code className={styles.spectrumNoticeCode}>
                  {`OLLAMA_ORIGINS=${window.location.origin}`}
                </code>
              </div>
            )}
            {sourceOpen ? (
              <div className={styles.spectrumSourceEditor}>
                <SpectrumField
                  label={t('settingsSpectrumProviderName')}
                  value={current.name}
                  onCommit={(value) => updateProvider(current.id, { name: value || current.name })}
                />
                <label className={styles.spectrumFormRow}>
                  <span className={styles.spectrumStackLabel}>{t('settingsSpectrumProtocol')}</span>
                  <Select
                    ariaLabel={t('settingsSpectrumProtocol')}
                    value={current.protocol}
                    options={PROTOCOLS.map((item) => ({
                      value: item,
                      label: t(PROTOCOL_LABELS[item]),
                    }))}
                    onChange={(protocol) => {
                      updateProvider(current.id, { protocol })
                      // 换协议后原生能力不再成立，逐条关掉
                      for (const model of providerModels) {
                        updateModel(model.id, { native: false, safety: false })
                      }
                    }}
                  />
                </label>
                <SpectrumField
                  label={t('settingsSpectrumBaseUrl')}
                  value={current.baseUrl}
                  placeholder="https://api.openai.com/v1"
                  onCommit={(value) => updateProvider(current.id, { baseUrl: value })}
                />
                <label className={styles.spectrumFormRow}>
                  <span className={styles.spectrumStackLabel}>{t('settingsSpectrumBilling')}</span>
                  <Select
                    ariaLabel={t('settingsSpectrumBilling')}
                    value={current.billing ?? 'usage'}
                    options={BILLING_MODES.map((item) => ({
                      value: item,
                      label: t(BILLING_LABELS[item]),
                    }))}
                    onChange={(value) =>
                      updateProvider(current.id, { billing: value as BillingMode })
                    }
                  />
                  {(current.billing ?? 'usage') !== 'usage' ? (
                    <span className={styles.spectrumHint}>{t('settingsSpectrumBillingHint')}</span>
                  ) : null}
                </label>
                <SpectrumField
                  label={t('settingsSpectrumApiKey')}
                  value={key}
                  secret
                  placeholder={
                    providerNeedsKey(current) ? undefined : t('settingsSpectrumApiKeyOptional')
                  }
                  onCommit={(value) => writeProviderKey(current.id, value)}
                />
                {providerNeedsKey(current) ? null : (
                  <span className={styles.spectrumHint}>{t('settingsSpectrumLocalCorsHint')}</span>
                )}
                <SpectrumField
                  label={t('settingsSpectrumTimeout')}
                  value={String(current.timeoutSeconds)}
                  onCommit={(value) => {
                    const seconds = Math.round(Number(value))
                    if (Number.isFinite(seconds)) {
                      updateProvider(current.id, {
                        timeoutSeconds: Math.min(600, Math.max(5, seconds)),
                      })
                    }
                  }}
                />
              </div>
            ) : null}
            <div className={styles.spectrumModelsHead}>
              <div>
                <span className={styles.spectrumSectionTitle}>
                  {t('settingsSpectrumTabModels')}
                </span>
                <span className={styles.spectrumHint}>
                  {t('settingsSpectrumAvailableCount', { count: availableModels.length })}
                </span>
              </div>
              <div className={styles.spectrumModelTools}>
                <input
                  className={styles.spectrumField}
                  value={search}
                  placeholder={t('settingsSpectrumSearchModel')}
                  onChange={(event) => setSearch(event.target.value)}
                />
                <Button
                  variant="outlined"
                  size="m"
                  className={styles.cellButton}
                  disabled={fetching}
                  onClick={() => void fetchModels()}
                >
                  {fetching ? t('settingsSpectrumFetching') : t('settingsSpectrumFetchModels')}
                </Button>
                <Button
                  variant="outlined"
                  size="m"
                  className={styles.cellButton}
                  onClick={() => setCreating(true)}
                >
                  {t('settingsSpectrumCustomModel')}
                </Button>
              </div>
            </div>
            <div className={styles.spectrumSectionLabel}>{t('settingsSpectrumConfigured')}</div>
            {visibleModels.length === 0 ? (
              <p className={styles.description}>{t('settingsSpectrumEmptyModels')}</p>
            ) : (
              <div className={styles.spectrumModelList}>
                {visibleModels.map((model) => (
                  <div key={model.id} className={styles.spectrumModelItem}>
                    <div className={styles.spectrumModelInfo}>
                      <div className={styles.spectrumModelName}>
                        {model.name}
                        {model.id === activeId ? (
                          <span className={styles.spectrumBadgeCurrent}>
                            {t('settingsSpectrumActive')}
                          </span>
                        ) : null}
                      </div>
                      <div className={styles.spectrumModelCode}>{model.modelId}</div>
                      <ModelBadges model={model} />
                    </div>
                    <div className={styles.spectrumModelActions}>
                      <LimitSwitch
                        checked={model.enabled}
                        label={model.name}
                        onChange={(enabled) => updateModel(model.id, { enabled })}
                      />
                      <Button
                        variant="outlined"
                        size="m"
                        className={styles.cellButton}
                        disabled={model.id === activeId}
                        onClick={() => setActiveModel(model.id)}
                      >
                        {t('settingsSpectrumSetActive')}
                      </Button>
                      <Button
                        variant="outlined"
                        size="m"
                        className={styles.cellButton}
                        disabled={testingId === model.id || (providerNeedsKey(current) && !key)}
                        onClick={() => void test(model)}
                      >
                        {testingId === model.id
                          ? t('settingsSpectrumTesting')
                          : t('settingsSpectrumTest')}
                      </Button>
                      <Button
                        variant="outlined"
                        size="m"
                        className={styles.cellButton}
                        onClick={() => setEditing(model)}
                      >
                        {t('settingsSpectrumConfigure')}
                      </Button>
                      <Button
                        variant="dangerOutlined"
                        size="m"
                        className={styles.cellButton}
                        onClick={() => removeModel(model.id)}
                      >
                        {t('settingsSpectrumRemoveModel')}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className={styles.spectrumSectionLabel}>{t('settingsSpectrumAvailable')}</div>
            {availableModels.length === 0 ? (
              <p className={styles.description}>{t('settingsSpectrumNoAvailable')}</p>
            ) : (
              <div className={styles.spectrumModelList}>
                {availableModels.map((item) => (
                  <div key={item.id} className={styles.spectrumModelItem}>
                    <div className={styles.spectrumModelInfo}>
                      <div className={styles.spectrumModelName}>{item.name || item.id}</div>
                      <div className={styles.spectrumModelCode}>{item.id}</div>
                    </div>
                    <div className={styles.spectrumModelActions}>
                      <Button
                        variant="outlined"
                        size="m"
                        className={styles.cellButton}
                        onClick={() => addModel(current.id, item.id, item.name)}
                      >
                        {t('settingsSpectrumAdd')}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <p className={styles.description}>{t('settingsSpectrumEmpty')}</p>
        )}
      </section>
      {current && (creating || editing) ? (
        <SpectrumModelEditor
          provider={current}
          model={editing ?? undefined}
          onClose={() => {
            setCreating(false)
            setEditing(null)
          }}
        />
      ) : null}
      {providerDialog ? (
        <SpectrumProviderDialog
          onClose={() => setProviderDialog(false)}
          onCreated={(id) => {
            setSelectedId(id)
            setAutoFetchId(id)
          }}
        />
      ) : null}
    </div>
  )
}

/** 添加搜索源：每行一个来源，已添加的不可再选 */
const AddSearchDialog = ({ onClose }: { onClose: () => void }) => {
  const t = useTranslate()
  const entries = useSearch((state) => state.entries)
  return (
    <Modal
      title={t('settingsSearchAdd')}
      closable
      className={styles.spectrumDialog}
      mainClassName={styles.spectrumDialogMain}
      onClose={onClose}
    >
      <div className={styles.spectrumProviderGrid}>
        {SEARCH_PRESETS.map((preset) => {
          const added = entries.some((entry) => entry.id === preset.id)
          return (
            <button
              key={preset.id}
              type="button"
              disabled={added}
              aria-disabled={added}
              className={styles.spectrumProviderOption}
              onClick={() => {
                if (added) {
                  return
                }
                addSearchProvider(preset.id, '')
                onClose()
              }}
            >
              <ProviderIcon presetId={preset.id} fallback={t(preset.nameKey)} />
              <span className={styles.spectrumProviderOptionText}>
                <span className={styles.spectrumProviderOptionName}>{t(preset.nameKey)}</span>
                <span className={styles.spectrumProviderOptionMeta}>
                  {added ? t('settingsProviderAdded') : t(preset.hintKey)}
                </span>
              </span>
            </button>
          )
        })}
      </div>
    </Modal>
  )
}

/** 搜索源：指派开关放在列表前面，来源多时不用滑到底；各来源可切换或删除 */
const SpectrumSearch = () => {
  const t = useTranslate()
  const entries = useSearch((state) => state.entries)
  const activeId = useSearch((state) => state.activeId)
  const [dialog, setDialog] = useState(false)
  return (
    <>
      <SettingCell
        label={t('settingsSearch')}
        description={t('settingsSearchDescription')}
        status={null}
        action={
          <Button
            variant="outlined"
            size="m"
            className={styles.cellButton}
            onClick={() => setDialog(true)}
          >
            {t('settingsSearchAdd')}
          </Button>
        }
      />
      {entries.length > 0 ? <SearchRoles entries={entries} /> : null}
      {entries.map((entry) => {
        const preset = findSearchPreset(entry.provider)
        return (
          <div key={entry.id} className={styles.spectrumGroup}>
            <SettingCell
              label={entry.name}
              description={preset ? t(preset.hintKey) : undefined}
              status={null}
              action={
                <div className={styles.limitControl}>
                  <Button
                    variant="outlined"
                    size="m"
                    className={styles.cellButton}
                    disabled={activeId === entry.id}
                    onClick={() => setActiveSearch(entry.id)}
                  >
                    {activeId === entry.id
                      ? t('settingsSpectrumActive')
                      : t('settingsSpectrumSetActive')}
                  </Button>
                  <Button
                    variant="dangerOutlined"
                    size="m"
                    className={styles.cellButton}
                    onClick={() => removeSearch(entry.id)}
                  >
                    {t('settingsSearchRemove')}
                  </Button>
                </div>
              }
            />
            {preset?.needsKey ? (
              <SpectrumField
                label={t('settingsSearchKey')}
                value={readSearchKey(entry.id)}
                secret
                onCommit={(value) => writeSearchKey(entry.id, value)}
              />
            ) : null}
            {entry.provider === 'local' ? (
              <>
                <SpectrumField
                  label={t('settingsRelay')}
                  value={entry.baseUrl}
                  placeholder={DEFAULT_RELAY}
                  onCommit={(value) => updateSearch(entry.id, { baseUrl: value })}
                />
                <p className={styles.spectrumHint}>
                  {t('settingsRelayHint', { url: entry.baseUrl || DEFAULT_RELAY })}
                </p>
              </>
            ) : null}
            {entry.provider === 'searxng' || entry.provider === 'dashscope' ? (
              <SpectrumField
                label={t('settingsSearchBaseUrl')}
                value={entry.baseUrl}
                placeholder={
                  entry.provider === 'dashscope'
                    ? 'https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com'
                    : 'https://searx.example.com'
                }
                onCommit={(value) => updateSearch(entry.id, { baseUrl: value })}
              />
            ) : null}
            {entry.provider === 'dashscope' ? (
              <SpectrumField
                label={t('settingsSearchModel')}
                value={entry.model ?? ''}
                placeholder="qwen-plus"
                onCommit={(value) => updateSearch(entry.id, { model: value })}
              />
            ) : null}
            {entry.provider === 'zhipu' ? (
              <label className={styles.spectrumFormRow}>
                <span className={styles.spectrumStackLabel}>{t('settingsSearchEngine')}</span>
                <Select
                  ariaLabel={t('settingsSearchEngine')}
                  value={entry.engine || 'search_pro'}
                  options={[
                    { value: 'search_pro', label: t('settingsSearchEnginePro') },
                    { value: 'search_std', label: t('settingsSearchEngineStd') },
                    { value: 'search_pro_sogou', label: t('settingsSearchEngineSogou') },
                    { value: 'search_pro_quark', label: t('settingsSearchEngineQuark') },
                  ]}
                  onChange={(value) => updateSearch(entry.id, { engine: value })}
                />
              </label>
            ) : null}
          </div>
        )
      })}
      {dialog ? <AddSearchDialog onClose={() => setDialog(false)} /> : null}
    </>
  )
}

/**
 * 复合搜索提供商：一个用途用一个搜索源。
 * 对用户只说「配置搜索提供商」，指派为空时沿用当前搜索源。
 */
const SearchRoles = ({ entries }: { entries: SearchEntry[] }) => {
  const t = useTranslate()
  const roles = useSearch((state) => state.roles)
  const options = [
    { value: '', label: t('settingsSearchRoleDefault') },
    ...entries.map((entry) => ({ value: entry.id, label: entry.name })),
  ]
  // 只有带图片接口的来源能搜图，其余不列进来，避免选中后才发现不可用
  const imageOptions = [
    { value: '', label: t('settingsSearchRoleDefault') },
    ...entries
      .filter((entry) => findSearchPreset(entry.provider)?.image)
      .map((entry) => ({ value: entry.id, label: entry.name })),
  ]
  return (
    <div className={styles.spectrumGroup}>
      <SettingCell
        label={t('settingsSearchComposite')}
        description={t('settingsSearchCompositeHint')}
        status={null}
        action={null}
      />
      <label className={styles.spectrumFormRow}>
        <span className={styles.spectrumStackLabel}>{t('settingsSearchRoleKeyword')}</span>
        <Select
          ariaLabel={t('settingsSearchRoleKeyword')}
          value={roles.keyword ?? ''}
          options={options}
          onChange={(value) => setSearchRole('keyword', value || null)}
        />
      </label>
      <label className={styles.spectrumFormRow}>
        <span className={styles.spectrumStackLabel}>{t('settingsSearchRoleFetch')}</span>
        <Select
          ariaLabel={t('settingsSearchRoleFetch')}
          value={roles.fetch ?? ''}
          options={options}
          onChange={(value) => setSearchRole('fetch', value || null)}
        />
      </label>
      {imageOptions.length > 1 ? (
        <label className={styles.spectrumFormRow}>
          <span className={styles.spectrumStackLabel}>{t('settingsSearchRoleImage')}</span>
          <Select
            ariaLabel={t('settingsSearchRoleImage')}
            value={roles.image ?? ''}
            options={imageOptions}
            onChange={(value) => setSearchRole('image', value || null)}
          />
        </label>
      ) : (
        <p className={styles.spectrumHint}>{t('settingsSearchRoleImageNone')}</p>
      )}
    </div>
  )
}

/** 添加语音服务商：TTS 与 ASR 各自一份列表，同一服务商只允许一条 */
const AddSpeechDialog = ({ kind, onClose }: { kind: SpeechKind; onClose: () => void }) => {
  const t = useTranslate()
  const entries = useSpeech((state) => state.entries)
  const presets = SPEECH_PRESETS.filter((item) => item.kind === kind)
  return (
    <Modal
      title={kind === 'tts' ? t('settingsSpeechAddTts') : t('settingsSpeechAddAsr')}
      closable
      className={styles.spectrumDialog}
      mainClassName={styles.spectrumDialogMain}
      onClose={onClose}
    >
      <div className={styles.spectrumProviderGrid}>
        {presets.map((preset) => {
          const added = entries.some(
            (entry) =>
              entry.kind === kind &&
              (entry.presetId
                ? entry.presetId === preset.id
                : entry.protocol === preset.protocol && preset.id !== 'custom')
          )
          return (
            <button
              key={preset.id}
              type="button"
              disabled={added}
              aria-disabled={added}
              className={styles.spectrumProviderOption}
              onClick={() => {
                if (added) {
                  return
                }
                addSpeech({ kind, presetId: preset.id })
                onClose()
              }}
            >
              <ProviderIcon presetId={preset.id} fallback={t(preset.nameKey)} />
              <span className={styles.spectrumProviderOptionText}>
                <span className={styles.spectrumProviderOptionName}>{t(preset.nameKey)}</span>
                <span className={styles.spectrumProviderOptionMeta}>
                  {added
                    ? t('settingsProviderAdded')
                    : preset.id === 'deepseek'
                      ? 'DeepSeek'
                      : t('settingsSpectrumSpeechOpenai')}
                </span>
              </span>
            </button>
          )
        })}
      </div>
    </Modal>
  )
}

/** 语音：TTS 与 ASR 分成两块，各自一条当前使用项 */
const SpectrumSpeech = () => {
  const t = useTranslate()
  const entries = useSpeech((state) => state.entries)
  const activeTtsId = useSpeech((state) => state.activeTtsId)
  const activeAsrId = useSpeech((state) => state.activeAsrId)
  const [adding, setAdding] = useState<SpeechKind | null>(null)
  return (
    <>
      {(['tts', 'asr'] as const).map((kind) => {
        const activeId = kind === 'tts' ? activeTtsId : activeAsrId
        const kindEntries = entries.filter((entry) => entry.kind === kind)
        return (
          <div key={kind} className={styles.spectrumCard}>
            <SettingCell
              label={kind === 'tts' ? t('settingsSpeechTts') : t('settingsSpeechAsr')}
              description={
                kind === 'tts'
                  ? t('settingsSpeechTtsDescription')
                  : t('settingsSpeechAsrDescription')
              }
              status={null}
              action={
                <Button
                  variant="outlined"
                  size="m"
                  className={styles.cellButton}
                  onClick={() => setAdding(kind)}
                >
                  {t('settingsSpeechAdd')}
                </Button>
              }
            />
            {kindEntries.map((entry) => {
              const preset = entry.presetId ? findSpeechPreset(kind, entry.presetId) : undefined
              return (
                <div key={entry.id} className={styles.spectrumGroup}>
                  <SettingCell
                    label={entry.name}
                    description={
                      preset
                        ? t(preset.nameKey)
                        : entry.protocol === 'deepseek'
                          ? 'DeepSeek'
                          : t('settingsSpectrumSpeechOpenai')
                    }
                    status={null}
                    action={
                      <div className={styles.limitControl}>
                        <Button
                          variant="outlined"
                          size="m"
                          className={styles.cellButton}
                          disabled={activeId === entry.id}
                          onClick={() => setActiveSpeech(entry.id)}
                        >
                          {activeId === entry.id
                            ? t('settingsSpectrumActive')
                            : t('settingsSpectrumSetActive')}
                        </Button>
                        <Button
                          variant="dangerOutlined"
                          size="m"
                          className={styles.cellButton}
                          onClick={() => removeSpeech(entry.id)}
                        >
                          {t('settingsSpectrumSpeechRemove')}
                        </Button>
                      </div>
                    }
                  />
                  <div className={styles.spectrumFormGrid}>
                    {entry.protocol === 'deepseek' ? null : (
                      <label className={styles.spectrumFormRow}>
                        <span className={styles.spectrumStackLabel}>
                          {t('settingsSpectrumSpeechModel')}
                        </span>
                        <input
                          className={styles.spectrumField}
                          value={entry.model}
                          placeholder={entry.kind === 'tts' ? 'tts-1' : 'whisper-1'}
                          onChange={(event) =>
                            updateSpeech(entry.id, { model: event.target.value })
                          }
                        />
                      </label>
                    )}
                    {entry.kind === 'tts' ? (
                      <label className={styles.spectrumFormRow}>
                        <span className={styles.spectrumStackLabel}>
                          {t('settingsSpectrumSpeechVoice')}
                        </span>
                        {entry.protocol === 'deepseek' ? (
                          <Select
                            ariaLabel={t('settingsSpectrumSpeechVoice')}
                            value={entry.voice === 'tide' ? 'tide' : 'stella'}
                            options={[
                              { value: 'stella', label: t('settingsSpeechVoiceStella') },
                              { value: 'tide', label: t('settingsSpeechVoiceTide') },
                            ]}
                            onChange={(voice) => updateSpeech(entry.id, { voice })}
                          />
                        ) : (
                          <input
                            className={styles.spectrumField}
                            value={entry.voice}
                            placeholder="alloy"
                            onChange={(event) =>
                              updateSpeech(entry.id, { voice: event.target.value })
                            }
                          />
                        )}
                      </label>
                    ) : null}
                  </div>
                  {entry.protocol === 'deepseek' ? null : (
                    <SpectrumField
                      label={t('settingsSpectrumSpeechBaseUrl')}
                      value={entry.baseUrl}
                      placeholder="https://api.openai.com/v1"
                      onCommit={(value) => updateSpeech(entry.id, { baseUrl: value })}
                    />
                  )}
                  <SpectrumField
                    label={t('settingsSpectrumSpeechKey')}
                    value={readSpeechKey(entry.id)}
                    secret
                    onCommit={(value) => writeSpeechKey(entry.id, value)}
                  />
                </div>
              )
            })}
          </div>
        )
      })}
      {adding ? <AddSpeechDialog kind={adding} onClose={() => setAdding(null)} /> : null}
    </>
  )
}

/** 辅助模型：读图 / 听音频各指定一条模型；文本由模型用工具自己读 */
const SpectrumAux = () => {
  const t = useTranslate()
  const aux = useSpectrum((state) => state.aux)
  const models = useSpectrum((state) => state.models)
  return (
    <>
      <p className={styles.description}>{t('settingsSpectrumAuxDescription')}</p>
      {(['image', 'audio'] as const).map((role) => (
        <SettingCell
          key={role}
          label={t(`settingsSpectrumAux${role[0].toUpperCase()}${role.slice(1)}` as never)}
          description={aux[role] ? undefined : t('settingsSpectrumAuxNone')}
          status={null}
          action={
            <Select
              ariaLabel={role}
              value={aux[role] ?? ''}
              options={[
                { value: '', label: t('settingsSpectrumAuxNone') },
                ...models.map((model) => ({ value: model.id, label: model.name })),
              ]}
              onChange={(value) => setAuxModel(role, value || null)}
            />
          }
        />
      ))}
    </>
  )
}

/** 模型谱：模型（提供商源 + 模型列表）/ 语音 / 辅助模型 */
const SpectrumSettings = () => {
  const t = useTranslate()
  const [tab, setTab] = useState<SpectrumTab>('models')
  const labels: Record<SpectrumTab, string> = {
    models: t('settingsSpectrumTabModels'),
    search: t('settingsSpectrumTabSearch'),
    speech: t('settingsSpectrumTabSpeech'),
    aux: t('settingsSpectrumTabAux'),
  }
  return (
    <>
      <div className={styles.spectrumTabs} role="tablist">
        {SPECTRUM_TABS.map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={tab === item}
            className={clsx(styles.spectrumTab, tab === item && styles.spectrumTabActive)}
            onClick={(event) => {
              setTab(item)
              // 切换后回到内容顶部，避免沿用上一页的滚动位置
              const panel = event.currentTarget.closest('[role="tabpanel"]')
              if (panel instanceof HTMLElement) {
                panel.scrollTop = 0
              }
            }}
          >
            {labels[item]}
          </button>
        ))}
      </div>
      {tab === 'models' ? (
        <SpectrumModels />
      ) : tab === 'search' ? (
        <SpectrumSearch />
      ) : tab === 'speech' ? (
        <SpectrumSpeech />
      ) : (
        <SpectrumAux />
      )}
    </>
  )
}

/**
 * 扩展功能：输入框内的模型选择器与推理等级滑条。
 * 滑条参考 Microqian2th 的开源插件 dsh-codex-effort-slider（MIT）。
 */
const ExtensionsSettings = () => {
  const t = useTranslate()
  const extensionsEnabled = useSettings((state) => state.extensionsEnabled)
  const spectrumEnabled = useSettings((state) => state.spectrumEnabled)
  const modelParamsEnabled = useSettings((state) => state.modelParamsEnabled)
  const syncEnabled = useSettings((state) => state.syncEnabled)
  const cotTranslationEnabled = useSettings((state) => state.cotTranslationEnabled)
  const cotProvider = useSettings((state) => state.cotProvider)
  const suggestionsEnabled = useSettings((state) => state.suggestionsEnabled)
  const fineReadingEnabled = useSettings((state) => state.fineReadingEnabled)
  const subagentsEnabled = useSettings((state) => state.subagentsEnabled)
  const maxSubagentDepth = useSettings((state) => state.maxSubagentDepth)
  const cursorEnabled = useSettings((state) => state.cursorEnabled)
  const forkEnabled = useSettings((state) => state.forkEnabled)
  const spoilerEnabled = useSettings((state) => state.spoilerEnabled)
  const cardEnabled = useSettings((state) => state.cardEnabled)
  const balanceToolEnabled = useSettings((state) => state.balanceToolEnabled)
  const imageGenEnabled = useSettings((state) => state.imageGenEnabled)
  const galleryEnabled = useSettings((state) => state.galleryEnabled)
  const betterSearchEnabled = useSettings((state) => state.betterSearchEnabled)
  const searchMode = useSettings((state) => state.searchMode)

  return (
    <>
      <SettingCell
        label={t('settingsSpectrum')}
        description={t('settingsSpectrumDescription')}
        status={null}
        action={
          <LimitSwitch
            checked={spectrumEnabled}
            label={t('settingsSpectrum')}
            onChange={(next) => {
              setSpectrumEnabled(next)
              if (next) {
                // 模型与推理等级、调整模型参数都是模型谱的必选项：只跟着开，关掉模型谱时不自动关
                setExtensionsEnabled(true)
                setModelParamsEnabled(true)
                seedSpectrum()
              }
            }}
          />
        }
      />
      <SettingCell
        label={t('settingsExtensions')}
        description={t('settingsExtensionsDescription')}
        status={null}
        action={
          <LimitSwitch
            checked={extensionsEnabled || spectrumEnabled}
            label={t('settingsExtensions')}
            disabled={spectrumEnabled}
            onChange={setExtensionsEnabled}
          />
        }
      />
      <SettingCell
        label={t('settingsModelParams')}
        description={t('settingsModelParamsDescription')}
        status={null}
        action={
          <LimitSwitch
            checked={modelParamsEnabled || spectrumEnabled}
            label={t('settingsModelParams')}
            disabled={spectrumEnabled}
            onChange={setModelParamsEnabled}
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
        description={
          spectrumEnabled ? t('settingsSubagentsTakenOver') : t('settingsSubagentsDescription')
        }
        status={null}
        action={
          <div className={styles.limitControl}>
            <Select
              ariaLabel={t('settingsSubagentDepth')}
              value={String(maxSubagentDepth)}
              disabled={!subagentsEnabled || spectrumEnabled}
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
      <SettingCell
        label={t('settingsSpoiler')}
        description={t('settingsSpoilerDescription')}
        status={null}
        action={
          <LimitSwitch
            checked={spoilerEnabled}
            label={t('settingsSpoiler')}
            onChange={setSpoilerEnabled}
          />
        }
      />
      <SettingCell
        label={t('settingsCard')}
        description={t('settingsCardDescription')}
        status={null}
        action={
          <LimitSwitch checked={cardEnabled} label={t('settingsCard')} onChange={setCardEnabled} />
        }
      />
      <SettingCell
        label={t('settingsBalanceTool')}
        description={t('settingsBalanceToolDescription')}
        status={null}
        action={
          <LimitSwitch
            checked={balanceToolEnabled}
            label={t('settingsBalanceTool')}
            onChange={setBalanceToolEnabled}
          />
        }
      />
      <SettingCell
        label={t('settingsImageGen')}
        description={t('settingsImageGenDescription')}
        status={null}
        action={
          <LimitSwitch
            checked={imageGenEnabled}
            label={t('settingsImageGen')}
            onChange={setImageGenEnabled}
          />
        }
      />
      <SettingCell
        label={t('settingsGallery')}
        description={t('settingsGalleryDescription')}
        status={null}
        action={
          <LimitSwitch
            checked={galleryEnabled}
            label={t('settingsGallery')}
            onChange={setGalleryEnabled}
          />
        }
      />
      <SettingCell
        label={t('settingsBetterSearch')}
        description={t('settingsBetterSearchDescription')}
        status={null}
        action={
          <LimitSwitch
            checked={betterSearchEnabled}
            label={t('settingsBetterSearch')}
            onChange={setBetterSearchEnabled}
          />
        }
      />
      {betterSearchEnabled ? (
        <SettingCell
          label={t('searchMode')}
          description={t('searchModeDescription')}
          status={null}
          action={
            <Select
              ariaLabel={t('searchMode')}
              value={searchMode}
              options={[
                { value: 'off', label: t('searchModeOff') },
                { value: 'smart', label: t('searchModeSmart') },
                { value: 'standard', label: t('searchModeStandard') },
                { value: 'strict', label: t('searchModeStrict') },
              ]}
              onChange={setSearchMode}
            />
          }
        />
      ) : null}
      <SettingCell
        label={t('settingsSync')}
        description={t('settingsSyncDescription')}
        status={null}
        action={
          <LimitSwitch
            checked={syncEnabled}
            label={t('settingsSync')}
            onChange={(next) => {
              setSyncEnabled(next)
              if (next) {
                void syncNow()
              }
            }}
          />
        }
      />
    </>
  )
}

/**
 * 图片生成配置：OpenAI 兼容接口，密钥跟着设置同步，但只以密文上传。
 * 尺寸与张数作为默认值，模型调用时可以在工具参数里覆盖。
 */
const ImageGenSettings = () => {
  const t = useTranslate()
  const baseUrl = useSettings((state) => state.imageGenBaseUrl)
  const apiKey = useSettings((state) => state.imageGenApiKey)
  const model = useSettings((state) => state.imageGenModel)
  const size = useSettings((state) => state.imageGenSize)
  const count = useSettings((state) => state.imageGenCount)
  const supportsEdit = useSettings((state) => state.imageGenSupportsEdit)
  return (
    <>
      <SyncTextSetting
        label={t('settingsImageGenBaseUrl')}
        value={baseUrl}
        placeholder="https://api.openai.com/v1"
        onCommit={setImageGenBaseUrl}
      />
      <SyncTextSetting
        label={t('settingsImageGenApiKey')}
        value={apiKey}
        secret
        onCommit={setImageGenApiKey}
      />
      <SyncTextSetting
        label={t('settingsImageGenModel')}
        value={model}
        placeholder="gpt-image-1"
        onCommit={setImageGenModel}
      />
      <SyncTextSetting
        label={t('settingsImageGenSize')}
        value={size}
        placeholder="1024x1024"
        onCommit={setImageGenSize}
      />
      <SettingCell
        label={t('settingsImageGenCount')}
        status={null}
        action={
          <LimitNumberInput
            value={count}
            min={1}
            max={4}
            unit={t('settingsImageGenCountUnit')}
            label={t('settingsImageGenCount')}
            disabled={false}
            onChange={setImageGenCount}
          />
        }
      />
      <SettingCell
        label={t('settingsImageGenSupportsEdit')}
        description={t('settingsImageGenSupportsEditDescription')}
        status={null}
        action={
          <LimitSwitch
            checked={supportsEdit}
            label={t('settingsImageGenSupportsEdit')}
            onChange={setImageGenSupportsEdit}
          />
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
