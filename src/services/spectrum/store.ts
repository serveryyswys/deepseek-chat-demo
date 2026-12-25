import { create } from 'zustand'
import { onSettingsApplied, useSettings } from '../settings.js'
import { noteSettingsChange } from '../sync/settingsSync.js'
import { CATALOG, findCatalog, findPreset } from './catalog.js'
import {
  emptyPricing,
  isBillingMode,
  modelRef,
  type BillingMode,
  type Capability,
  type ModelConfig,
  type ModelPricing,
  type ParamValue,
  type ProviderConfig,
  type ThinkingLevel,
} from './types.js'

/** 提供商与模型放在一个键里整体同步；各提供商的 API Key 单独存本机，不参与同步 */
const STORE_KEY = 'chat-demo:spectrum'
const KEY_PREFIX = 'chat-demo:spectrum-key:'

/** 拿不到上下文的一律按 8K；思考等级未知时默认不启用，用户可逐条改 */
export const FALLBACK_CONTEXT = 8192
export const DEFAULT_THINKING: ThinkingLevel = 0

/** 辅助模型：按任务类型指定用哪条模型，空表示不指定 */
export type AuxRole = 'image' | 'audio'
export type AuxModels = Record<AuxRole, string | null>

const AUX_ROLES: readonly AuxRole[] = ['image', 'audio']

const emptyAux = (): AuxModels => ({ image: null, audio: null })

type SpectrumData = {
  providers: ProviderConfig[]
  models: ModelConfig[]
  activeModelId: string | null
  aux: AuxModels
}

type SpectrumState = SpectrumData & {
  /** 已经按 DS API Key 初始化过，避免删光后又被自动补回 */
  seeded: boolean
}

const read = (key: string): string | null => {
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
    // 存储不可用时只在内存生效
  }
}

const empty = (): SpectrumState => ({
  providers: [],
  models: [],
  activeModelId: null,
  aux: emptyAux(),
  seeded: false,
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const parseProvider = (value: unknown): ProviderConfig | null => {
  if (!isRecord(value)) {
    return null
  }
  const { id, name, protocol, baseUrl, presetId, timeoutSeconds, billing } = value
  if (typeof id !== 'string' || typeof name !== 'string' || typeof baseUrl !== 'string') {
    return null
  }
  if (protocol !== 'anthropic' && protocol !== 'openai-chat' && protocol !== 'openai-responses') {
    if (protocol !== 'gemini') {
      return null
    }
  }
  return {
    id,
    name,
    protocol,
    baseUrl,
    ...(typeof presetId === 'string' ? { presetId } : {}),
    timeoutSeconds:
      Number.isFinite(Number(timeoutSeconds)) && Number(timeoutSeconds) > 0
        ? Math.min(600, Math.max(5, Math.round(Number(timeoutSeconds))))
        : 120,
    ...(isBillingMode(billing) ? { billing } : {}),
  }
}

const parsePricing = (value: unknown): ModelPricing => {
  const base = emptyPricing()
  if (!isRecord(value)) {
    return base
  }
  const num = (input: unknown) => (Number.isFinite(Number(input)) ? Math.max(0, Number(input)) : 0)
  // 时段只认 HH:MM，写错的丢掉，避免算出离谱价格
  const clock = (input: unknown): string | null =>
    typeof input === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(input) ? input : null
  // 旧数据没有 days 字段，按每天生效处理
  const allDays = [0, 1, 2, 3, 4, 5, 6]
  const weekdays = (input: unknown): number[] => {
    if (!Array.isArray(input)) {
      return allDays
    }
    return [
      ...new Set(
        input.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6)
      ),
    ].sort((a, b) => a - b)
  }
  const windows = Array.isArray(value.windows)
    ? value.windows.flatMap((item) => {
        if (!isRecord(item)) {
          return []
        }
        const start = clock(item.start)
        const end = clock(item.end)
        if (!start || !end) {
          return []
        }
        return [
          {
            days: weekdays(item.days),
            start,
            end,
            input: num(item.input),
            output: num(item.output),
            cacheInput: num(item.cacheInput),
            cacheOutput: num(item.cacheOutput),
          },
        ]
      })
    : []
  const peaks = Array.isArray(value.peaks)
    ? value.peaks.flatMap((item) => {
        if (!isRecord(item)) {
          return []
        }
        const start = clock(item.start)
        const end = clock(item.end)
        if (!start || !end) {
          return []
        }
        return [{ days: weekdays(item.days), start, end }]
      })
    : []
  const flatRate = {
    input: num(value.input),
    output: num(value.output),
    cacheInput: num(value.cacheInput),
    cacheOutput: num(value.cacheOutput),
  }
  // 峰价、谷价缺省时沿用常规价，切换模式后不至于全为 0
  const rate = (input: unknown) => {
    if (!isRecord(input)) {
      return flatRate
    }
    return {
      input: num(input.input),
      output: num(input.output),
      cacheInput: num(input.cacheInput),
      cacheOutput: num(input.cacheOutput),
    }
  }
  return {
    enabled: value.enabled === true,
    mode: value.mode === 'window' ? 'window' : value.mode === 'peak' ? 'peak' : 'flat',
    cache: value.cache === true,
    ...flatRate,
    unit: value.unit === 'per-1k' ? 'per-1k' : 'per-1m',
    currency: value.currency === 'USD' ? 'USD' : 'CNY',
    windows,
    peak: rate(value.peak),
    valley: rate(value.valley),
    peaks,
  }
}

const parseModel = (value: unknown, provider?: ProviderConfig): ModelConfig | null => {
  if (!isRecord(value)) {
    return null
  }
  const {
    id,
    providerId,
    modelId,
    name,
    enabled,
    capabilities,
    contextSize,
    maxThinking,
    params,
    native,
    safety,
  } = value
  if (
    typeof id !== 'string' ||
    typeof providerId !== 'string' ||
    typeof modelId !== 'string' ||
    typeof name !== 'string'
  ) {
    return null
  }
  const tier = Number(maxThinking)
  // 旧数据没有原生开关：DeepSeek 原生协议的模型按原生处理，其余协议一律不原生
  const nativeDefault = Boolean(
    provider?.presetId === 'deepseek' && provider.protocol === 'anthropic' && modelId
  )
  return {
    id,
    providerId,
    modelId,
    name,
    enabled: enabled !== false,
    capabilities: Array.isArray(capabilities)
      ? (capabilities.filter((item): item is Capability =>
          ['text', 'image', 'audio', 'tools'].includes(String(item))
        ) as Capability[])
      : ['text'],
    contextSize:
      Number.isFinite(Number(contextSize)) && Number(contextSize) > 0
        ? Math.round(Number(contextSize))
        : FALLBACK_CONTEXT,
    maxOutput: Number.isFinite(Number(value.maxOutput)) ? Math.max(0, Number(value.maxOutput)) : 0,
    maxThinking: (tier >= 1 && tier <= 3 ? Math.round(tier) : tier === 0 ? 0 : DEFAULT_THINKING) as
      | 0
      | 1
      | 2
      | 3,
    params: isRecord(params) ? (params as Record<string, ParamValue>) : {},
    native: typeof native === 'boolean' ? native : Boolean(nativeDefault),
    safety: safety === true,
    pricing: parsePricing((value as { pricing?: unknown }).pricing),
    ...(value.roleplay === 'claude' ? { roleplay: 'claude' as const } : {}),
  }
}

const load = (): SpectrumState => {
  const raw = read(STORE_KEY)
  if (!raw) {
    return empty()
  }
  try {
    const value = JSON.parse(raw) as unknown
    if (!isRecord(value)) {
      return empty()
    }
    const providers = Array.isArray(value.providers)
      ? value.providers.flatMap((item) => {
          const parsed = parseProvider(item)
          return parsed ? [parsed] : []
        })
      : []
    const models = Array.isArray(value.models)
      ? value.models.flatMap((item) => {
          const providerId = isRecord(item) ? item.providerId : undefined
          const provider = providers.find((entry) => entry.id === providerId)
          const parsed = parseModel(item, provider)
          return parsed && provider ? [parsed] : []
        })
      : []
    const active = typeof value.activeModelId === 'string' ? value.activeModelId : null
    const rawAux = isRecord(value.aux) ? value.aux : {}
    const aux = emptyAux()
    for (const role of AUX_ROLES) {
      const ref = rawAux[role]
      aux[role] = typeof ref === 'string' && models.some((model) => model.id === ref) ? ref : null
    }
    return {
      providers,
      models,
      aux,
      activeModelId: models.some((model) => model.id === active) ? active : (models[0]?.id ?? null),
      seeded: value.seeded === true,
    }
  } catch {
    return empty()
  }
}

export const useSpectrum = create<SpectrumState>(load)

const persist = () => {
  const { providers, models, activeModelId, aux, seeded } = useSpectrum.getState()
  write(STORE_KEY, JSON.stringify({ providers, models, activeModelId, aux, seeded }))
  // 模型谱跟着设置一起同步：记下改动时间，下一轮同步把整块推上去
  noteSettingsChange()
}

// 远端设置（含模型谱）同步下来之后重建内存状态
onSettingsApplied(() => useSpectrum.setState(load()))

/** 应用云端同步来的模型谱数据 */
export const applySpectrumSnapshot = (raw: string | null): void => {
  if (raw === null) {
    write(STORE_KEY, null)
    useSpectrum.setState(empty())
    return
  }
  write(STORE_KEY, raw)
  useSpectrum.setState(load())
}

export const spectrumKey = (providerId: string): string => `${KEY_PREFIX}${providerId}`

export const readProviderKey = (providerId: string): string => read(spectrumKey(providerId)) ?? ''

export const writeProviderKey = (providerId: string, apiKey: string): void => {
  write(spectrumKey(providerId), apiKey || null)
}

/** 本轮实际要请求的模型：启用的模型里当前选中的那个 */
export type ActiveModel = { model: ModelConfig; provider: ProviderConfig; apiKey: string }

export const activeModel = (): ActiveModel | null => {
  const { models, providers, activeModelId } = useSpectrum.getState()
  const model =
    models.find((item) => item.id === activeModelId && item.enabled) ??
    models.find((item) => item.enabled)
  if (!model) {
    return null
  }
  const provider = providers.find((item) => item.id === model.providerId)
  if (!provider) {
    return null
  }
  return { model, provider, apiKey: readProviderKey(provider.id) }
}

const uniqueProviderId = (base: string): string => {
  const ids = new Set(useSpectrum.getState().providers.map((item) => item.id))
  let id = base
  let index = 2
  while (ids.has(id)) {
    id = `${base}-${index}`
    index += 1
  }
  return id
}

/** 添加提供商：预设直接用名字与地址，自定义需要自己填 */
export const addProvider = (input: {
  presetId?: string
  name?: string
  protocol?: ProviderConfig['protocol']
  baseUrl?: string
  apiKey?: string
  billing?: BillingMode
}): string => {
  const preset = findPreset(input.presetId)
  const name = input.name?.trim() || preset?.name || '自定义提供商'
  const protocol = input.protocol ?? preset?.protocol ?? 'openai-chat'
  const baseUrl = (input.baseUrl ?? preset?.baseUrl ?? '').trim()
  const id = uniqueProviderId((preset?.presetId ?? 'provider').replace(/[^\w-]/g, '-'))
  const provider: ProviderConfig = {
    id,
    name,
    protocol,
    baseUrl,
    ...(preset ? { presetId: preset.presetId } : {}),
    timeoutSeconds: 120,
    ...(input.billing && input.billing !== 'usage' ? { billing: input.billing } : {}),
  }
  useSpectrum.setState((state) => ({ providers: [...state.providers, provider], seeded: true }))
  if (input.apiKey) {
    writeProviderKey(id, input.apiKey)
  }
  persist()
  return id
}

export const updateProvider = (id: string, patch: Partial<Omit<ProviderConfig, 'id'>>): void => {
  useSpectrum.setState((state) => ({
    providers: state.providers.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  }))
  persist()
}

export const removeProvider = (id: string): void => {
  const state = useSpectrum.getState()
  const models = state.models.filter((item) => item.providerId !== id)
  useSpectrum.setState({
    providers: state.providers.filter((item) => item.id !== id),
    models,
    activeModelId: models.some((item) => item.id === state.activeModelId)
      ? state.activeModelId
      : (models[0]?.id ?? null),
  })
  write(spectrumKey(id), null)
  persist()
}

const presetKeyOf = (presetId: string | undefined): string =>
  presetId === 'deepseek-openai' || presetId === 'deepseek-responses'
    ? 'deepseek'
    : (presetId ?? '')

const catalogOf = (providerId: string, modelId: string) => {
  const provider = useSpectrum.getState().providers.find((item) => item.id === providerId)
  const presetId = presetKeyOf(provider?.presetId)
  return (
    CATALOG.find(
      (item) =>
        item.modelId === modelId && (item.presetId === presetId || item.presetId === providerId)
    ) ?? CATALOG.find((item) => item.modelId === modelId)
  )
}

/** 添加模型：已收录的带出能力与上下文，未收录的按未知处理 */
export const addModel = (providerId: string, modelId: string, name?: string): string => {
  const id = modelRef(providerId, modelId)
  const found = catalogOf(providerId, modelId)
  const provider = useSpectrum.getState().providers.find((item) => item.id === providerId)
  const native = Boolean(provider?.presetId === 'deepseek' && provider.protocol === 'anthropic')
  const model: ModelConfig = {
    id,
    providerId,
    modelId,
    name: name?.trim() || found?.name || modelId,
    enabled: true,
    capabilities: found?.capabilities ?? ['text', 'tools'],
    contextSize: found && found.contextSize > 0 ? found.contextSize : FALLBACK_CONTEXT,
    maxOutput: found?.maxOutput ?? 0,
    maxThinking: found?.maxThinking ?? DEFAULT_THINKING,
    params: {},
    native,
    safety: native ? useSettings.getState().safetyCheckEnabled : false,
    pricing: found?.pricing
      ? {
          ...emptyPricing(),
          enabled: true,
          cache: found.pricing.cache,
          input: found.pricing.input,
          output: found.pricing.output,
          cacheInput: found.pricing.cacheInput,
          unit: 'per-1m',
          currency: found.pricing.currency,
        }
      : emptyPricing(),
  }
  useSpectrum.setState((state) => ({
    models: state.models.some((item) => item.id === id) ? state.models : [...state.models, model],
    activeModelId: state.activeModelId ?? id,
    seeded: true,
  }))
  persist()
  return id
}

export const updateModel = (id: string, patch: Partial<Omit<ModelConfig, 'id'>>): void => {
  useSpectrum.setState((state) => ({
    models: state.models.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  }))
  persist()
}

export const removeModel = (id: string): void => {
  const state = useSpectrum.getState()
  const models = state.models.filter((item) => item.id !== id)
  useSpectrum.setState({
    models,
    activeModelId:
      state.activeModelId === id
        ? (models.find((item) => item.enabled)?.id ?? null)
        : state.activeModelId,
  })
  persist()
}

/** 指定某类任务用哪条模型；传 null 表示不指定 */
export const setAuxModel = (role: AuxRole, id: string | null): void => {
  useSpectrum.setState((state) => ({ aux: { ...state.aux, [role]: id } }))
  persist()
}

export const setActiveModel = (id: string): void => {
  useSpectrum.setState({ activeModelId: id })
  persist()
}

/**
 * 首次启用模型谱时按对话 API Key 建一条 DeepSeek 提供商与两个模型；
 * 没有 Key 时保持空表，等用户自己加提供商。
 */
export const seedSpectrum = (): void => {
  const state = useSpectrum.getState()
  if (state.seeded || state.providers.length > 0) {
    return
  }
  const apiKey = useSettings.getState().apiKey
  if (!apiKey) {
    useSpectrum.setState({ seeded: true })
    persist()
    return
  }
  const providerId = addProvider({ presetId: 'deepseek', apiKey })
  // 首次只带两条常用模型，其余留在目录里等用户自己加
  for (const modelId of ['deepseek-flash', 'deepseek-v4-pro']) {
    const item = findCatalog('deepseek', modelId)
    addModel(providerId, modelId, item?.name)
  }
  setActiveModel(modelRef(providerId, 'deepseek-flash'))
}

/** 当前模型谱里选中的模型（给界面展示用） */
export const currentModelLabel = (): string => {
  const active = activeModel()
  return active?.model.name ?? ''
}

export const contextOf = (model: ModelConfig): number =>
  model.contextSize > 0 ? model.contextSize : FALLBACK_CONTEXT

export { findCatalog }
