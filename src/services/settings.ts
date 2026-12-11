import { create } from 'zustand'
import type { ChatModel, CreateMessageRequest, EffortLevel } from './api/types.js'
import type { TtsVoice } from './api/speech.js'
import { normalizeLocation, type UserLocation } from './location.js'

/** 思考过程翻译使用的匿名翻译服务 */
export type CotProvider = 'google' | 'bing'

/** 内置模型之外的值不写进设置，避免请求体类型漂移 */
export const CHAT_MODELS: readonly ChatModel[] = ['deepseek-flash', 'deepseek-v4-pro']

export const isChatModel = (value: unknown): value is ChatModel =>
  typeof value === 'string' && (CHAT_MODELS as readonly string[]).includes(value)

export const EFFORT_LEVELS: readonly EffortLevel[] = ['off', 'low', 'high', 'max']

/** 极速传输可选的并发数 */
export const TURBO_CONCURRENCY = [16, 32, 64, 128] as const
export type TurboConcurrency = (typeof TURBO_CONCURRENCY)[number]

export const isTurboConcurrency = (value: unknown): value is TurboConcurrency =>
  typeof value === 'number' && (TURBO_CONCURRENCY as readonly number[]).includes(value)

export const isEffortLevel = (value: unknown): value is EffortLevel =>
  typeof value === 'string' && (EFFORT_LEVELS as readonly string[]).includes(value)

export type Locale = 'zh-CN' | 'en-US'

/** 附加提示词里的时间精度：只给日期 / 大致时间 / 精确到分 */
export const TIME_MODES = ['date', 'rough', 'exact'] as const
export type TimeMode = (typeof TIME_MODES)[number]

export const isTimeMode = (value: unknown): value is TimeMode =>
  typeof value === 'string' && (TIME_MODES as readonly string[]).includes(value)

/** 扩展功能「更好的联网搜索」的四种模式：关闭 / 智能 / 标准 / 严格 */
export const SEARCH_MODES = ['off', 'smart', 'standard', 'strict'] as const
export type SearchMode = (typeof SEARCH_MODES)[number]

export const isSearchMode = (value: unknown): value is SearchMode =>
  typeof value === 'string' && (SEARCH_MODES as readonly string[]).includes(value)

/** 主题偏好；默认跟随系统 */
export type ThemePreference = 'light' | 'dark' | 'system'

/** 本机设置，存 localStorage：API Key、语言、主题、位置、朗读音色、深度思考与智能搜索开关、侧边栏收起状态 */
type Settings = {
  apiKey: string | null
  locale: Locale
  themePreference: ThemePreference
  location: UserLocation | null
  ttsVoice: TtsVoice
  thinking: boolean
  search: boolean
  siderCollapsed: boolean
  /** 同一回答累计重新生成次数限制（官网 regenerate_quota） */
  regenerateLimitEnabled: boolean
  regenerateLimit: number
  /** 单位时间（秒）内可修改输入/重新生成的次数上限 */
  rateLimitEnabled: boolean
  rateLimitWindow: number
  rateLimitCount: number
  /** 正文在前端的展示速度（字符/秒），0 表示跟随模型 */
  outputSpeed: number
  /** 防沉迷：每日消费金额上限（元） */
  budgetLimitEnabled: boolean
  budgetLimit: number
  /** 内容安全审核：开启时请求携带 safety_check（high） */
  safetyCheckEnabled: boolean
  /** 设置里显示「模型参数」页 */
  modelParamsEnabled: boolean
  /** 模型参数总开关：关闭时采样与输出参数一律按默认（不携带字段） */
  modelParamsMaster: boolean
  temperatureEnabled: boolean
  temperature: number
  topPEnabled: boolean
  topP: number
  maxTokensEnabled: boolean
  maxTokens: number
  stopSequencesEnabled: boolean
  stopSequences: string
  /** 自定义提示词：追加在默认系统提示词之后 */
  customPromptEnabled: boolean
  customPrompt: string
  /** 附加提示词：是否把当前时间、地区、模型名称告诉模型 */
  reminderTimeEnabled: boolean
  /** 时间精度：只给日期 / 大致时间 / 精确到分 */
  reminderTimeMode: TimeMode
  reminderLocationEnabled: boolean
  reminderModelEnabled: boolean
  /** 附加提示词：用户名称与生日 */
  reminderUserEnabled: boolean
  userName: string
  reminderBirthdayEnabled: boolean
  userBirthday: string
  /** 协同存储：把会话同步到 S3 兼容存储 */
  syncEnabled: boolean
  syncEndpoint: string
  syncRegion: string
  syncBucket: string
  syncAccessKey: string
  syncSecretKey: string
  syncPrefix: string
  syncUsePathStyle: boolean
  syncIntervalMinutes: number
  /** 是否启用并发传输；关闭后上传与下载都逐个进行 */
  syncParallel: boolean
  /** 同时传输的对象数，1 表示逐个传输 */
  syncConcurrency: number
  /** 极速传输：使用更高的并发数，仅并发传输开启时生效 */
  syncTurbo: boolean
  syncTurboConcurrency: TurboConcurrency
  /** 恢复模式：同步只下载云端内容并覆盖本地，不上传本机改动 */
  syncRestore: boolean
  /** 设备管理密钥：踢出其他设备时校验，只存本机（sync-* 不参与设置同步） */
  syncAdminKey: string
  /** 本机是否参与设置项同步（只接收云端设置）；这是本机开关，本身不参与同步 */
  syncSettings: boolean
  /** 本机是否作为配置项源（只上传本机设置）；同一时间建议只开一台 */
  settingsSource: boolean
  /** 扩展功能：输入框内的模型选择器与推理等级滑条 */
  extensionsEnabled: boolean
  model: ChatModel
  effort: EffortLevel
  /** 扩展功能：把展开的思考内容机器翻译为界面语言 */
  cotTranslationEnabled: boolean
  cotProvider: CotProvider
  /** 扩展功能：回答完成后生成三个「猜你想问」 */
  suggestionsEnabled: boolean
  /** 扩展功能：超长文本改用 read_file / grep 工具按需读取 */
  fineReadingEnabled: boolean
  /** 扩展功能：允许主代理派遣子代理 */
  subagentsEnabled: boolean
  /** 子代理最大递归深度 */
  maxSubagentDepth: number
  /** 模型谱接管子代理：存活时间的决定方式与时长 */
  subagentLifeMode: 'fixed' | 'ai'
  subagentLifeMinutes: number
  /** 模型谱接管子代理：模型的决定方式与指定模型 */
  subagentModelMode: 'fixed' | 'ai'
  subagentModelId: string
  /** 扩展功能：允许模型用光标回改自己写过的正文 */
  cursorEnabled: boolean
  /** 扩展功能：回答操作栏提供「在新对话中分支」 */
  forkEnabled: boolean
  /** 扩展功能：!内容! 渲染成点击才显示的挡板 */
  spoilerEnabled: boolean
  /** 扩展功能：<card>{json}</card> 渲染成信息卡片 */
  cardEnabled: boolean
  /** 扩展功能：模型可主动查询账户余额 */
  balanceToolEnabled: boolean
  /** 趣味项：未开模型谱时让内置 DeepSeek 自称 Claude */
  claudeRoleplayEnabled: boolean
  /** 扩展功能：允许模型生成图片 */
  imageGenEnabled: boolean
  /** 扩展功能：设置里的「图库」图片管理器 */
  galleryEnabled: boolean
  /** 扩展功能：模型谱，用自建的多提供商模型列表替换内置模型 */
  spectrumEnabled: boolean
  /** 扩展功能：把联网搜索拆成关闭 / 智能 / 标准 / 严格四种模式 */
  betterSearchEnabled: boolean
  /** 更细的联网搜索模式；扩展关闭时该值不参与请求 */
  searchMode: SearchMode
  /** 图片生成的服务地址，OpenAI 兼容，例如 https://api.openai.com/v1 */
  imageGenBaseUrl: string
  /** 图片生成服务的密钥；本机保存，不参与设置同步 */
  imageGenApiKey: string
  /** 图片模型名，例如 gpt-image-1 */
  imageGenModel: string
  /** 默认尺寸，形如 1024x1024 */
  imageGenSize: string
  /** 每次生成的图片张数 */
  imageGenCount: number
  /** 图片模型是否支持 /images/edits；不支持时参考图随生成请求发送 */
  imageGenSupportsEdit: boolean
}

const KEYS = {
  apiKey: 'chat-demo:api-key',
  locale: 'chat-demo:locale',
  location: 'chat-demo:location',
  themePreference: 'chat-demo:theme-preference',
  ttsVoice: 'chat-demo:tts-voice',
  thinking: 'chat-demo:thinking',
  search: 'chat-demo:search',
  siderCollapsed: 'chat-demo:sider-collapsed',
  regenerateLimitEnabled: 'chat-demo:regenerate-limit-enabled',
  regenerateLimit: 'chat-demo:regenerate-limit',
  rateLimitEnabled: 'chat-demo:rate-limit-enabled',
  rateLimitWindow: 'chat-demo:rate-limit-window',
  rateLimitCount: 'chat-demo:rate-limit-count',
  outputSpeed: 'chat-demo:output-speed',
  budgetLimitEnabled: 'chat-demo:budget-limit-enabled',
  budgetLimit: 'chat-demo:budget-limit',
  safetyCheckEnabled: 'chat-demo:safety-check-enabled',
  modelParamsEnabled: 'chat-demo:model-params-enabled',
  modelParamsMaster: 'chat-demo:model-params-master',
  temperatureEnabled: 'chat-demo:temperature-enabled',
  temperature: 'chat-demo:temperature',
  topPEnabled: 'chat-demo:top-p-enabled',
  topP: 'chat-demo:top-p',
  maxTokensEnabled: 'chat-demo:max-tokens-enabled',
  maxTokens: 'chat-demo:max-tokens',
  stopSequencesEnabled: 'chat-demo:stop-sequences-enabled',
  stopSequences: 'chat-demo:stop-sequences',
  customPromptEnabled: 'chat-demo:custom-prompt-enabled',
  customPrompt: 'chat-demo:custom-prompt',
  reminderTimeEnabled: 'chat-demo:reminder-time-enabled',
  reminderTimeMode: 'chat-demo:reminder-time-mode',
  reminderLocationEnabled: 'chat-demo:reminder-location-enabled',
  reminderModelEnabled: 'chat-demo:reminder-model-enabled',
  reminderUserEnabled: 'chat-demo:reminder-user-enabled',
  userName: 'chat-demo:user-name',
  reminderBirthdayEnabled: 'chat-demo:reminder-birthday-enabled',
  userBirthday: 'chat-demo:user-birthday',
  syncEnabled: 'chat-demo:sync-enabled',
  syncEndpoint: 'chat-demo:sync-endpoint',
  syncRegion: 'chat-demo:sync-region',
  syncBucket: 'chat-demo:sync-bucket',
  syncAccessKey: 'chat-demo:sync-access-key',
  syncSecretKey: 'chat-demo:sync-secret-key',
  syncPrefix: 'chat-demo:sync-prefix',
  syncUsePathStyle: 'chat-demo:sync-path-style',
  syncIntervalMinutes: 'chat-demo:sync-interval',
  syncParallel: 'chat-demo:sync-parallel',
  syncConcurrency: 'chat-demo:sync-concurrency',
  syncTurbo: 'chat-demo:sync-turbo',
  syncTurboConcurrency: 'chat-demo:sync-turbo-concurrency',
  syncRestore: 'chat-demo:sync-restore',
  syncAdminKey: 'chat-demo:sync-admin-key',
  syncSettings: 'chat-demo:sync-settings',
  settingsSource: 'chat-demo:sync-settings-source',
  extensionsEnabled: 'chat-demo:extensions-enabled',
  model: 'chat-demo:model',
  effort: 'chat-demo:effort',
  cotTranslationEnabled: 'chat-demo:cot-translation-enabled',
  cotProvider: 'chat-demo:cot-provider',
  suggestionsEnabled: 'chat-demo:suggestions-enabled',
  fineReadingEnabled: 'chat-demo:fine-reading-enabled',
  subagentsEnabled: 'chat-demo:subagents-enabled',
  maxSubagentDepth: 'chat-demo:max-subagent-depth',
  subagentLifeMode: 'chat-demo:subagent-life-mode',
  subagentLifeMinutes: 'chat-demo:subagent-life-minutes',
  subagentModelMode: 'chat-demo:subagent-model-mode',
  subagentModelId: 'chat-demo:subagent-model-id',
  cursorEnabled: 'chat-demo:cursor-enabled',
  forkEnabled: 'chat-demo:fork-enabled',
  spoilerEnabled: 'chat-demo:spoiler-enabled',
  cardEnabled: 'chat-demo:card-enabled',
  balanceToolEnabled: 'chat-demo:balance-tool-enabled',
  claudeRoleplayEnabled: 'chat-demo:claude-roleplay-enabled',
  imageGenEnabled: 'chat-demo:image-gen-enabled',
  galleryEnabled: 'chat-demo:gallery-enabled',
  spectrumEnabled: 'chat-demo:spectrum-enabled',
  spectrumData: 'chat-demo:spectrum',
  spectrumSpeech: 'chat-demo:spectrum-speech',
  betterSearchEnabled: 'chat-demo:better-search-enabled',
  searchMode: 'chat-demo:search-mode',
  imageGenBaseUrl: 'chat-demo:image-gen-base-url',
  imageGenApiKey: 'chat-demo:image-gen-api-key',
  imageGenModel: 'chat-demo:image-gen-model',
  imageGenSize: 'chat-demo:image-gen-size',
  imageGenCount: 'chat-demo:image-gen-count',
  imageGenSupportsEdit: 'chat-demo:image-gen-supports-edit',
} as const

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  } catch {
    // 存储不可用时只在内存中生效
  }
}

/** 位置选择模式跟随浏览器语言，与应用内选择的界面语言无关。 */
export const isChineseBrowser = (): boolean =>
  (typeof navigator === 'undefined' ? 'zh' : navigator.language).toLowerCase().startsWith('zh')

const initialLocale = (): Locale => {
  const saved = read(KEYS.locale)
  if (saved === 'zh-CN' || saved === 'en-US') {
    return saved
  }
  return isChineseBrowser() ? 'zh-CN' : 'en-US'
}

const initialLocation = (): UserLocation | null => {
  try {
    const location = normalizeLocation(JSON.parse(read(KEYS.location) ?? 'null'))
    if (!location) {
      return null
    }
    return isChineseBrowser()
      ? location.region === 'CN' && location.province
        ? location
        : null
      : { region: location.region }
  } catch {
    return null
  }
}

/** 未保存过时跟随系统 */
const initialThemePreference = (): ThemePreference => {
  const saved = read(KEYS.themePreference)
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

/** 未保存过时使用服务端默认音色 stella（海星） */
const initialTtsVoice = (): TtsVoice => (read(KEYS.ttsVoice) === 'tide' ? 'tide' : 'stella')

/** 读取整数限制；非法或越界时回退默认值，避免页面被极端输入卡住 */
const readLimit = (key: string, fallback: number, min: number, max: number): number => {
  const value = Number(read(key))
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback
}

/** 读取金额（可带小数），非法或越界时回退默认值 */
const readAmount = (key: string, fallback: number, min: number, max: number): number => {
  const value = Number(read(key))
  return Number.isFinite(value) && value >= min && value <= max ? value : fallback
}

/** 模型与推理等级：只接受已知取值，未知一律回退默认 */
const initialModel = (): ChatModel => {
  const saved = read(KEYS.model)
  return isChatModel(saved) ? saved : 'deepseek-flash'
}

const initialEffort = (): EffortLevel => {
  const saved = read(KEYS.effort)
  const effort = isEffortLevel(saved) ? saved : 'off'
  // 旧数据里深度思考已开但等级仍是 Off：按 High 处理，避免「已开 + Off」的矛盾状态
  if (effort === 'off' && read(KEYS.thinking) === 'true') {
    return 'high'
  }
  return effort
}

/** 从 localStorage 读出完整设置；应用远端设置时也用它重建状态 */
const readSettings = (): Settings => ({
  apiKey: read(KEYS.apiKey),
  locale: initialLocale(),
  location: initialLocation(),
  themePreference: initialThemePreference(),
  ttsVoice: initialTtsVoice(),
  thinking: read(KEYS.thinking) === 'true',
  search: read(KEYS.search) === 'true',
  siderCollapsed: read(KEYS.siderCollapsed) === 'true',
  regenerateLimitEnabled: read(KEYS.regenerateLimitEnabled) === 'true',
  regenerateLimit: readLimit(KEYS.regenerateLimit, 5, 1, 99),
  rateLimitEnabled: read(KEYS.rateLimitEnabled) === 'true',
  rateLimitWindow: readLimit(KEYS.rateLimitWindow, 60, 1, 3600),
  rateLimitCount: readLimit(KEYS.rateLimitCount, 5, 1, 99),
  outputSpeed: readLimit(KEYS.outputSpeed, 0, 0, 240),
  budgetLimitEnabled: read(KEYS.budgetLimitEnabled) === 'true',
  budgetLimit: readAmount(KEYS.budgetLimit, 1, 0.01, 9999),
  // 官方 chat-demo 固定开启 high，这里保留同样默认，允许关闭
  safetyCheckEnabled: read(KEYS.safetyCheckEnabled) !== 'false',
  modelParamsEnabled: read(KEYS.modelParamsEnabled) === 'true',
  modelParamsMaster: read(KEYS.modelParamsMaster) === 'true',
  // 各项默认值即服务端默认：开启后不改值也不会改变行为
  temperatureEnabled: read(KEYS.temperatureEnabled) === 'true',
  temperature: readAmount(KEYS.temperature, 1, 0, 2),
  topPEnabled: read(KEYS.topPEnabled) === 'true',
  topP: readAmount(KEYS.topP, 1, 0, 1),
  maxTokensEnabled: read(KEYS.maxTokensEnabled) === 'true',
  maxTokens: readLimit(KEYS.maxTokens, 8192, 1, 393216),
  stopSequencesEnabled: read(KEYS.stopSequencesEnabled) === 'true',
  stopSequences: read(KEYS.stopSequences) ?? '',
  customPromptEnabled: read(KEYS.customPromptEnabled) === 'true',
  customPrompt: read(KEYS.customPrompt) ?? '',
  // 时间与地区沿用官方提醒，默认开启；用户信息默认不提供
  reminderTimeEnabled: read(KEYS.reminderTimeEnabled) !== 'false',
  reminderTimeMode: isTimeMode(read(KEYS.reminderTimeMode))
    ? (read(KEYS.reminderTimeMode) as TimeMode)
    : 'date',
  reminderLocationEnabled: read(KEYS.reminderLocationEnabled) !== 'false',
  reminderModelEnabled: read(KEYS.reminderModelEnabled) !== 'false',
  reminderUserEnabled: read(KEYS.reminderUserEnabled) === 'true',
  userName: read(KEYS.userName) ?? '',
  reminderBirthdayEnabled: read(KEYS.reminderBirthdayEnabled) === 'true',
  userBirthday: read(KEYS.userBirthday) ?? '',
  syncEnabled: read(KEYS.syncEnabled) === 'true',
  syncEndpoint: read(KEYS.syncEndpoint) ?? '',
  syncRegion: read(KEYS.syncRegion) ?? 'us-east-1',
  syncBucket: read(KEYS.syncBucket) ?? '',
  syncAccessKey: read(KEYS.syncAccessKey) ?? '',
  syncSecretKey: read(KEYS.syncSecretKey) ?? '',
  syncPrefix: read(KEYS.syncPrefix) ?? 'dschat/',
  // 自建服务（MinIO 等）默认走路径风格
  syncUsePathStyle: read(KEYS.syncUsePathStyle) !== 'false',
  syncIntervalMinutes: readLimit(KEYS.syncIntervalMinutes, 5, 1, 60),
  syncParallel: read(KEYS.syncParallel) !== 'false',
  syncConcurrency: readLimit(KEYS.syncConcurrency, 4, 1, 8),
  syncTurbo: read(KEYS.syncTurbo) === 'true',
  syncTurboConcurrency: (() => {
    const value = Number(read(KEYS.syncTurboConcurrency))
    return isTurboConcurrency(value) ? value : 32
  })(),
  syncRestore: read(KEYS.syncRestore) === 'true',
  syncAdminKey: read(KEYS.syncAdminKey) ?? '',
  syncSettings: read(KEYS.syncSettings) === 'true',
  settingsSource: read(KEYS.settingsSource) === 'true',
  extensionsEnabled: read(KEYS.extensionsEnabled) === 'true',
  model: initialModel(),
  effort: initialEffort(),
  cotTranslationEnabled: read(KEYS.cotTranslationEnabled) === 'true',
  cotProvider: read(KEYS.cotProvider) === 'bing' ? 'bing' : 'google',
  suggestionsEnabled: read(KEYS.suggestionsEnabled) === 'true',
  fineReadingEnabled: read(KEYS.fineReadingEnabled) === 'true',
  subagentsEnabled: read(KEYS.subagentsEnabled) === 'true',
  maxSubagentDepth: readLimit(KEYS.maxSubagentDepth, 2, 1, 4),
  subagentLifeMode: read(KEYS.subagentLifeMode) === 'fixed' ? 'fixed' : 'ai',
  subagentLifeMinutes: readLimit(KEYS.subagentLifeMinutes, 5, 1, 60),
  subagentModelMode: read(KEYS.subagentModelMode) === 'fixed' ? 'fixed' : 'ai',
  subagentModelId: read(KEYS.subagentModelId) ?? '',
  cursorEnabled: read(KEYS.cursorEnabled) === 'true',
  // 各扩展功能互不依赖，分支按钮只在自身开关打开时出现在操作栏
  forkEnabled: read(KEYS.forkEnabled) === 'true',
  spoilerEnabled: read(KEYS.spoilerEnabled) === 'true',
  cardEnabled: read(KEYS.cardEnabled) === 'true',
  balanceToolEnabled: read(KEYS.balanceToolEnabled) === 'true',
  claudeRoleplayEnabled: read(KEYS.claudeRoleplayEnabled) === 'true',
  imageGenEnabled: read(KEYS.imageGenEnabled) === 'true',
  galleryEnabled: read(KEYS.galleryEnabled) === 'true',
  spectrumEnabled: read(KEYS.spectrumEnabled) === 'true',
  betterSearchEnabled: read(KEYS.betterSearchEnabled) === 'true',
  searchMode: (() => {
    const value = read(KEYS.searchMode)
    return isSearchMode(value) ? value : 'smart'
  })(),
  imageGenBaseUrl: read(KEYS.imageGenBaseUrl) ?? '',
  imageGenApiKey: read(KEYS.imageGenApiKey) ?? '',
  imageGenModel: read(KEYS.imageGenModel) ?? '',
  imageGenSize: read(KEYS.imageGenSize) ?? '1024x1024',
  imageGenCount: readLimit(KEYS.imageGenCount, 1, 1, 4),
  imageGenSupportsEdit: read(KEYS.imageGenSupportsEdit) !== 'false',
})

export const useSettings = create<Settings>(readSettings)

export const setLocale = (locale: Locale) => {
  write(KEYS.locale, locale)
  useSettings.setState({ locale })
}

export const setLocation = (value: UserLocation | null) => {
  const location = normalizeLocation(value)
  write(KEYS.location, location ? JSON.stringify(location) : null)
  useSettings.setState({ location })
}

export const setThemePreference = (themePreference: ThemePreference) => {
  write(KEYS.themePreference, themePreference)
  useSettings.setState({ themePreference })
}

export const setTtsVoice = (ttsVoice: TtsVoice) => {
  write(KEYS.ttsVoice, ttsVoice)
  useSettings.setState({ ttsVoice })
}

export const setApiKey = (apiKey: string | null) => {
  write(KEYS.apiKey, apiKey)
  useSettings.setState({ apiKey })
}

export const setThinking = (thinking: boolean) => {
  write(KEYS.thinking, String(thinking))
  useSettings.setState({ thinking })
  // 深度思考打开时推理等级不能停在 Off：上次选过就沿用，没选过用 High
  if (thinking && useSettings.getState().effort === 'off') {
    setEffort('high')
  }
}

export const setSearch = (search: boolean) => {
  write(KEYS.search, String(search))
  useSettings.setState({ search })
}

export const setSiderCollapsed = (siderCollapsed: boolean) => {
  write(KEYS.siderCollapsed, String(siderCollapsed))
  useSettings.setState({ siderCollapsed })
}

export const setRegenerateLimitEnabled = (regenerateLimitEnabled: boolean) => {
  write(KEYS.regenerateLimitEnabled, String(regenerateLimitEnabled))
  useSettings.setState({ regenerateLimitEnabled })
}

export const setRegenerateLimit = (regenerateLimit: number) => {
  write(KEYS.regenerateLimit, String(regenerateLimit))
  useSettings.setState({ regenerateLimit })
}

export const setRateLimitEnabled = (rateLimitEnabled: boolean) => {
  write(KEYS.rateLimitEnabled, String(rateLimitEnabled))
  useSettings.setState({ rateLimitEnabled })
}

export const setRateLimitWindow = (rateLimitWindow: number) => {
  write(KEYS.rateLimitWindow, String(rateLimitWindow))
  useSettings.setState({ rateLimitWindow })
}

export const setRateLimitCount = (rateLimitCount: number) => {
  write(KEYS.rateLimitCount, String(rateLimitCount))
  useSettings.setState({ rateLimitCount })
}

/** 输出速率：0 跟随模型，其余为每秒展示的字符数 */
export const setOutputSpeed = (outputSpeed: number) => {
  const value = Math.min(240, Math.max(0, Math.round(outputSpeed)))
  write(KEYS.outputSpeed, String(value))
  useSettings.setState({ outputSpeed: value })
}

export const setBudgetLimitEnabled = (budgetLimitEnabled: boolean) => {
  write(KEYS.budgetLimitEnabled, String(budgetLimitEnabled))
  useSettings.setState({ budgetLimitEnabled })
}

export const setBudgetLimit = (budgetLimit: number) => {
  write(KEYS.budgetLimit, String(budgetLimit))
  useSettings.setState({ budgetLimit })
}

export const setSafetyCheckEnabled = (safetyCheckEnabled: boolean) => {
  write(KEYS.safetyCheckEnabled, String(safetyCheckEnabled))
  useSettings.setState({ safetyCheckEnabled })
}

/** 请求里的 safety_check：开启用 high，关闭时不携带该字段 */
export const safetyCheckParam = (): { level: 'high' } | undefined =>
  useSettings.getState().safetyCheckEnabled ? { level: 'high' } : undefined

export const setExtensionsEnabled = (extensionsEnabled: boolean) => {
  write(KEYS.extensionsEnabled, String(extensionsEnabled))
  useSettings.setState({ extensionsEnabled })
}

export const setModelParamsEnabled = (modelParamsEnabled: boolean) => {
  write(KEYS.modelParamsEnabled, String(modelParamsEnabled))
  useSettings.setState({ modelParamsEnabled })
}

export const setModelParamsMaster = (modelParamsMaster: boolean) => {
  write(KEYS.modelParamsMaster, String(modelParamsMaster))
  useSettings.setState({ modelParamsMaster })
}

export const setTemperatureEnabled = (temperatureEnabled: boolean) => {
  write(KEYS.temperatureEnabled, String(temperatureEnabled))
  useSettings.setState({ temperatureEnabled })
}

export const setTemperature = (temperature: number) => {
  const value = Math.min(2, Math.max(0, Math.round(temperature * 100) / 100))
  write(KEYS.temperature, String(value))
  useSettings.setState({ temperature: value })
}

export const setTopPEnabled = (topPEnabled: boolean) => {
  write(KEYS.topPEnabled, String(topPEnabled))
  useSettings.setState({ topPEnabled })
}

export const setTopP = (topP: number) => {
  const value = Math.min(1, Math.max(0, Math.round(topP * 100) / 100))
  write(KEYS.topP, String(value))
  useSettings.setState({ topP: value })
}

export const setMaxTokensEnabled = (maxTokensEnabled: boolean) => {
  write(KEYS.maxTokensEnabled, String(maxTokensEnabled))
  useSettings.setState({ maxTokensEnabled })
}

export const setMaxTokens = (maxTokens: number) => {
  const value = Math.min(393216, Math.max(1, Math.round(maxTokens)))
  write(KEYS.maxTokens, String(value))
  useSettings.setState({ maxTokens: value })
}

export const setStopSequencesEnabled = (stopSequencesEnabled: boolean) => {
  write(KEYS.stopSequencesEnabled, String(stopSequencesEnabled))
  useSettings.setState({ stopSequencesEnabled })
}

export const setStopSequences = (stopSequences: string) => {
  write(KEYS.stopSequences, stopSequences)
  useSettings.setState({ stopSequences })
}

export const setCustomPromptEnabled = (customPromptEnabled: boolean) => {
  write(KEYS.customPromptEnabled, String(customPromptEnabled))
  useSettings.setState({ customPromptEnabled })
}

export const setCustomPrompt = (customPrompt: string) => {
  write(KEYS.customPrompt, customPrompt)
  useSettings.setState({ customPrompt })
}

/** 附加提示词的各开关与用户信息：改动即刻进入下一次请求的提醒 */
export const setReminderTimeEnabled = (reminderTimeEnabled: boolean) => {
  write(KEYS.reminderTimeEnabled, String(reminderTimeEnabled))
  useSettings.setState({ reminderTimeEnabled })
}

export const setReminderTimeMode = (reminderTimeMode: TimeMode) => {
  const value = isTimeMode(reminderTimeMode) ? reminderTimeMode : 'date'
  write(KEYS.reminderTimeMode, value)
  useSettings.setState({ reminderTimeMode: value })
}

export const setReminderLocationEnabled = (reminderLocationEnabled: boolean) => {
  write(KEYS.reminderLocationEnabled, String(reminderLocationEnabled))
  useSettings.setState({ reminderLocationEnabled })
}

export const setReminderModelEnabled = (reminderModelEnabled: boolean) => {
  write(KEYS.reminderModelEnabled, String(reminderModelEnabled))
  useSettings.setState({ reminderModelEnabled })
}

export const setReminderUserEnabled = (reminderUserEnabled: boolean) => {
  write(KEYS.reminderUserEnabled, String(reminderUserEnabled))
  useSettings.setState({ reminderUserEnabled })
}

export const setUserName = (userName: string) => {
  write(KEYS.userName, userName)
  useSettings.setState({ userName })
}

export const setReminderBirthdayEnabled = (reminderBirthdayEnabled: boolean) => {
  write(KEYS.reminderBirthdayEnabled, String(reminderBirthdayEnabled))
  useSettings.setState({ reminderBirthdayEnabled })
}

export const setUserBirthday = (userBirthday: string) => {
  write(KEYS.userBirthday, userBirthday)
  useSettings.setState({ userBirthday })
}

/** 停止词：每行一个，忽略空行 */
export const parseStopSequences = (value: string): string[] =>
  value
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

/**
 * 主对话请求的采样与输出参数：总开关关闭或单项未开启时不携带该字段，
 * 交给服务端默认值；请求始终是流式的。
 */
export const modelParams = (): Pick<
  CreateMessageRequest,
  'temperature' | 'top_p' | 'max_tokens' | 'stop_sequences'
> => {
  const settings = useSettings.getState()
  if (!settings.modelParamsEnabled || !settings.modelParamsMaster) {
    return {}
  }
  const stop = parseStopSequences(settings.stopSequences)
  return {
    ...(settings.temperatureEnabled ? { temperature: settings.temperature } : {}),
    ...(settings.topPEnabled ? { top_p: settings.topP } : {}),
    ...(settings.maxTokensEnabled ? { max_tokens: settings.maxTokens } : {}),
    ...(settings.stopSequencesEnabled && stop.length > 0 ? { stop_sequences: stop } : {}),
  }
}

/** 自定义提示词：不受模型参数总开关影响，未开启或为空时不追加 */
export const customPromptSuffix = (): string => {
  const settings = useSettings.getState()
  return settings.customPromptEnabled ? settings.customPrompt.trim() : ''
}

export const setModel = (model: ChatModel) => {
  write(KEYS.model, model)
  useSettings.setState({ model })
}

export const setEffort = (effort: EffortLevel) => {
  // Off 表示不做推理：联动关闭深度思考，档位保留，重新开启时恢复
  if (effort === 'off') {
    if (useSettings.getState().thinking) {
      setThinking(false)
    }
    return
  }
  write(KEYS.effort, effort)
  useSettings.setState({ effort })
  // 选到具体档位时联动打开深度思考
  if (!useSettings.getState().thinking) {
    setThinking(true)
  }
}

export const setCotTranslationEnabled = (cotTranslationEnabled: boolean) => {
  write(KEYS.cotTranslationEnabled, String(cotTranslationEnabled))
  useSettings.setState({ cotTranslationEnabled })
}

export const setCotProvider = (cotProvider: CotProvider) => {
  write(KEYS.cotProvider, cotProvider)
  useSettings.setState({ cotProvider })
}

export const setSuggestionsEnabled = (suggestionsEnabled: boolean) => {
  write(KEYS.suggestionsEnabled, String(suggestionsEnabled))
  useSettings.setState({ suggestionsEnabled })
}

export const setFineReadingEnabled = (fineReadingEnabled: boolean) => {
  write(KEYS.fineReadingEnabled, String(fineReadingEnabled))
  useSettings.setState({ fineReadingEnabled })
}

export const setSubagentsEnabled = (subagentsEnabled: boolean) => {
  write(KEYS.subagentsEnabled, String(subagentsEnabled))
  useSettings.setState({ subagentsEnabled })
}

export const setSubagentLifeMode = (subagentLifeMode: 'fixed' | 'ai') => {
  write(KEYS.subagentLifeMode, subagentLifeMode)
  useSettings.setState({ subagentLifeMode })
}

export const setSubagentLifeMinutes = (subagentLifeMinutes: number) => {
  const value = Math.min(60, Math.max(1, Math.round(subagentLifeMinutes)))
  write(KEYS.subagentLifeMinutes, String(value))
  useSettings.setState({ subagentLifeMinutes: value })
}

export const setSubagentModelMode = (subagentModelMode: 'fixed' | 'ai') => {
  write(KEYS.subagentModelMode, subagentModelMode)
  useSettings.setState({ subagentModelMode })
}

export const setSubagentModelId = (subagentModelId: string) => {
  write(KEYS.subagentModelId, subagentModelId)
  useSettings.setState({ subagentModelId })
}

export const setMaxSubagentDepth = (maxSubagentDepth: number) => {
  const value = Math.min(4, Math.max(1, Math.round(maxSubagentDepth)))
  write(KEYS.maxSubagentDepth, String(value))
  useSettings.setState({ maxSubagentDepth: value })
}

export const setCursorEnabled = (cursorEnabled: boolean) => {
  write(KEYS.cursorEnabled, String(cursorEnabled))
  useSettings.setState({ cursorEnabled })
}

export const setForkEnabled = (forkEnabled: boolean) => {
  write(KEYS.forkEnabled, String(forkEnabled))
  useSettings.setState({ forkEnabled })
}

export const setSpoilerEnabled = (spoilerEnabled: boolean) => {
  write(KEYS.spoilerEnabled, String(spoilerEnabled))
  useSettings.setState({ spoilerEnabled })
}

export const setCardEnabled = (cardEnabled: boolean) => {
  write(KEYS.cardEnabled, String(cardEnabled))
  useSettings.setState({ cardEnabled })
}

export const setBalanceToolEnabled = (balanceToolEnabled: boolean) => {
  write(KEYS.balanceToolEnabled, String(balanceToolEnabled))
  useSettings.setState({ balanceToolEnabled })
}

export const setClaudeRoleplayEnabled = (claudeRoleplayEnabled: boolean) => {
  write(KEYS.claudeRoleplayEnabled, String(claudeRoleplayEnabled))
  useSettings.setState({ claudeRoleplayEnabled })
}

export const setImageGenEnabled = (imageGenEnabled: boolean) => {
  write(KEYS.imageGenEnabled, String(imageGenEnabled))
  useSettings.setState({ imageGenEnabled })
}

export const setGalleryEnabled = (galleryEnabled: boolean) => {
  write(KEYS.galleryEnabled, String(galleryEnabled))
  useSettings.setState({ galleryEnabled })
}

export const setSpectrumEnabled = (spectrumEnabled: boolean) => {
  write(KEYS.spectrumEnabled, String(spectrumEnabled))
  useSettings.setState({ spectrumEnabled })
}

export const setBetterSearchEnabled = (betterSearchEnabled: boolean) => {
  write(KEYS.betterSearchEnabled, String(betterSearchEnabled))
  useSettings.setState({ betterSearchEnabled })
}

export const setSearchMode = (searchMode: SearchMode) => {
  const value = isSearchMode(searchMode) ? searchMode : 'smart'
  write(KEYS.searchMode, value)
  useSettings.setState({ searchMode: value })
}

const setImageGenText = (
  key: keyof typeof KEYS,
  field: 'imageGenBaseUrl' | 'imageGenApiKey' | 'imageGenModel' | 'imageGenSize',
  value: string
) => {
  write(KEYS[key], value || null)
  useSettings.setState({ [field]: value } as Pick<Settings, typeof field>)
}

export const setImageGenBaseUrl = (value: string) =>
  setImageGenText('imageGenBaseUrl', 'imageGenBaseUrl', value)
export const setImageGenApiKey = (value: string) =>
  setImageGenText('imageGenApiKey', 'imageGenApiKey', value)
export const setImageGenModel = (value: string) =>
  setImageGenText('imageGenModel', 'imageGenModel', value)
export const setImageGenSize = (value: string) =>
  setImageGenText('imageGenSize', 'imageGenSize', value)

export const setImageGenCount = (imageGenCount: number) => {
  const value = Math.min(4, Math.max(1, Math.round(imageGenCount)))
  write(KEYS.imageGenCount, String(value))
  useSettings.setState({ imageGenCount: value })
}

export const setImageGenSupportsEdit = (imageGenSupportsEdit: boolean) => {
  write(KEYS.imageGenSupportsEdit, String(imageGenSupportsEdit))
  useSettings.setState({ imageGenSupportsEdit })
}

const setSyncText = (
  key: keyof typeof KEYS,
  field:
    | 'syncEndpoint'
    | 'syncRegion'
    | 'syncBucket'
    | 'syncAccessKey'
    | 'syncSecretKey'
    | 'syncPrefix',
  value: string
) => {
  write(KEYS[key], value)
  useSettings.setState({ [field]: value } as Pick<Settings, typeof field>)
}

export const setSyncEnabled = (syncEnabled: boolean) => {
  write(KEYS.syncEnabled, String(syncEnabled))
  useSettings.setState({ syncEnabled })
}

export const setSyncEndpoint = (value: string) => setSyncText('syncEndpoint', 'syncEndpoint', value)
export const setSyncRegion = (value: string) => setSyncText('syncRegion', 'syncRegion', value)
export const setSyncBucket = (value: string) => setSyncText('syncBucket', 'syncBucket', value)
export const setSyncAccessKey = (value: string) =>
  setSyncText('syncAccessKey', 'syncAccessKey', value)
export const setSyncSecretKey = (value: string) =>
  setSyncText('syncSecretKey', 'syncSecretKey', value)
export const setSyncPrefix = (value: string) => setSyncText('syncPrefix', 'syncPrefix', value)

export const setSyncUsePathStyle = (syncUsePathStyle: boolean) => {
  write(KEYS.syncUsePathStyle, String(syncUsePathStyle))
  useSettings.setState({ syncUsePathStyle })
}

export const setSyncParallel = (syncParallel: boolean) => {
  write(KEYS.syncParallel, String(syncParallel))
  useSettings.setState({ syncParallel })
}

export const setSyncConcurrency = (syncConcurrency: number) => {
  const value = Math.min(8, Math.max(1, Math.round(syncConcurrency)))
  write(KEYS.syncConcurrency, String(value))
  useSettings.setState({ syncConcurrency: value })
}

export const setSyncTurbo = (syncTurbo: boolean) => {
  write(KEYS.syncTurbo, String(syncTurbo))
  useSettings.setState({ syncTurbo })
}

export const setSyncTurboConcurrency = (value: number) => {
  const next = isTurboConcurrency(value) ? value : 32
  write(KEYS.syncTurboConcurrency, String(next))
  useSettings.setState({ syncTurboConcurrency: next })
}

export const setSyncAdminKey = (syncAdminKey: string) => {
  write(KEYS.syncAdminKey, syncAdminKey || null)
  useSettings.setState({ syncAdminKey })
}

export const setSyncRestore = (syncRestore: boolean) => {
  write(KEYS.syncRestore, String(syncRestore))
  useSettings.setState({ syncRestore })
}

export const setSyncSettings = (syncSettings: boolean) => {
  write(KEYS.syncSettings, String(syncSettings))
  useSettings.setState({ syncSettings })
}

export const setSettingsSource = (settingsSource: boolean) => {
  write(KEYS.settingsSource, String(settingsSource))
  useSettings.setState({ settingsSource })
}

/** 参与同步但上传前加密的项：对话与图片生成的 API Key 只以密文离开本机 */
export const ENCRYPTED_KEYS: readonly string[] = [KEYS.apiKey, KEYS.imageGenApiKey]

/** 参与设置同步的项：除本机协同连接 / 传输配置（chat-demo:sync-*）外的全部用户设置 */
export const SYNCED_KEYS: readonly string[] = Object.values(KEYS).filter(
  (key) => !key.startsWith('chat-demo:sync-')
)

/** 当前参与同步的设置原始值（localStorage 里的字符串） */
export const syncedSettings = (): Record<string, string> => {
  const values: Record<string, string> = {}
  for (const key of SYNCED_KEYS) {
    const value = read(key)
    if (value !== null) {
      values[key] = value
    }
  }
  return values
}

/**
 * 应用其他设备的设置：先写回 localStorage，再按同一套读取规则重建状态。
 * 只接受参与同步的键；密钥项在调用前已经解密，这里收到的都是明文。
 */
const appliedListeners = new Set<() => void>()

/** 远端设置写入后需要跟着重建的外部状态（如模型谱的独立 store） */
export const onSettingsApplied = (listener: () => void): (() => void) => {
  appliedListeners.add(listener)
  return () => appliedListeners.delete(listener)
}

export const applySyncedSettings = (values: Record<string, string>): void => {
  const allowed = new Set(SYNCED_KEYS)
  for (const [key, value] of Object.entries(values)) {
    if (allowed.has(key) && typeof value === 'string') {
      write(key, value)
    }
  }
  useSettings.setState(readSettings())
  for (const listener of appliedListeners) {
    listener()
  }
}

export const setSyncIntervalMinutes = (syncIntervalMinutes: number) => {
  const value = Math.min(60, Math.max(1, Math.round(syncIntervalMinutes)))
  write(KEYS.syncIntervalMinutes, String(value))
  useSettings.setState({ syncIntervalMinutes: value })
}
