import { useEffect } from 'react'
import { create } from 'zustand'
import { BalanceUnsupportedError, fetchBalance, fetchProviderBalance } from './api/balance.js'
import { useSettings } from './settings.js'
import { activeModel, useSpectrum } from './spectrum/store.js'
import { billingOf } from './spectrum/types.js'

/** 余额轮询间隔：与官网一致，20 秒一次 */
export const BALANCE_POLL_INTERVAL = 20_000
/** 切回页面时距上次检查超过该时间才立刻重查，避免来回切页频繁请求 */
const REFRESH_ON_VISIBLE_AFTER = 10_000

export type BalanceStatus = 'idle' | 'checking' | 'ok' | 'insufficient' | 'error'

/** 一次余额查询要打的对象：内置 DeepSeek 走站内接口，模型谱走对应提供商的余额接口 */
type BalanceSource = {
  /** 提示条里展示的名字（当前模型名） */
  label: string
  apiKey: string
  provider?: { presetId?: string; baseUrl: string }
  /** 资源包没有余额可查，只看每日额度限制 */
  canCheck: boolean
}

type BalanceState = {
  status: BalanceStatus
  checkedAt: number | null
  /** 本次结论对应的模型名，提示条按它措辞 */
  label: string | null
  check: (source: BalanceSource) => Promise<void>
  reset: () => void
}

// 只有最新一次请求能写状态；换 Key 或重置时旧结果直接丢弃
let requestId = 0
let pending: AbortController | null = null

/** 当前该查谁的余额：开了模型谱用选中的模型，否则用内置 DeepSeek Key */
const currentSource = (): BalanceSource | null => {
  const { spectrumEnabled, apiKey } = useSettings.getState()
  if (spectrumEnabled) {
    const active = activeModel()
    if (active) {
      return {
        label: active.model.name,
        apiKey: active.apiKey,
        provider: { presetId: active.provider.presetId, baseUrl: active.provider.baseUrl },
        // 资源包没有余额可读，改由每日额度限制兜住
        canCheck: billingOf(active.provider) !== 'package',
      }
    }
  }
  return apiKey ? { label: 'DeepSeek', apiKey, canCheck: true } : null
}

const signatureOf = (source: BalanceSource | null): string =>
  source
    ? [source.label, source.provider?.baseUrl ?? '', source.apiKey, String(source.canCheck)].join(
        '\u0000'
      )
    : ''

export const useBalance = create<BalanceState>((set, get) => ({
  status: 'idle',
  checkedAt: null,
  label: null,
  check: async (source) => {
    // 资源包没有余额接口：不请求，也不清掉错误兜底得出的提示
    if (!source.canCheck) {
      return
    }
    const id = ++requestId
    pending?.abort()
    const controller = new AbortController()
    pending = controller
    // 已有结论时保持原样，避免每轮轮询都让提示闪一下
    if (get().status === 'idle') {
      set({ status: 'checking' })
    }
    try {
      const snapshot = source.provider
        ? await fetchProviderBalance(source.provider, source.apiKey, controller.signal)
        : await fetchBalance(source.apiKey, controller.signal)
      if (id !== requestId) {
        return
      }
      set({
        status: snapshot.isAvailable ? 'ok' : 'insufficient',
        checkedAt: Date.now(),
        label: source.label,
      })
    } catch (error) {
      if (id !== requestId || controller.signal.aborted) {
        return
      }
      // 没有余额接口的厂商：静默停在这一状态，不提示也不误报
      if (error instanceof BalanceUnsupportedError) {
        if (get().status !== 'insufficient') {
          set({ status: 'idle', checkedAt: Date.now(), label: source.label })
        }
        return
      }
      // 网络或鉴权失败不覆盖已有结论，避免误报或误清余额不足提示
      if (get().status !== 'ok' && get().status !== 'insufficient') {
        set({ status: 'error', label: source.label })
      }
    } finally {
      if (pending === controller) {
        pending = null
      }
    }
  },
  reset: () => {
    requestId += 1
    pending?.abort()
    pending = null
    set({ status: 'idle', checkedAt: null, label: null })
  },
}))

/** 请求被服务端以余额不足拒绝时，立即切到不足状态，不等下一次轮询 */
export const markBalanceInsufficient = () => {
  const source = currentSource()
  useBalance.setState({
    status: 'insufficient',
    checkedAt: Date.now(),
    ...(source ? { label: source.label } : {}),
  })
}

/** 一轮请求结束后立刻复查余额：用量会改变余额，不必等下一次轮询 */
export const refreshBalance = () => {
  const source = currentSource()
  if (source?.canCheck) {
    void useBalance.getState().check(source)
  }
}

/** 模型主动查余额拿到的一次性结果；不写入轮询状态 */
export type BalanceReport = {
  label: string
  status: 'ok' | 'insufficient' | 'unsupported' | 'error'
  amount?: number
  currency?: string
}

/** 给工具调用用：查一次当前模型所属提供商的余额 */
export const queryBalance = async (signal?: AbortSignal): Promise<BalanceReport | null> => {
  const source = currentSource()
  if (!source) {
    return null
  }
  if (!source.canCheck) {
    return { label: source.label, status: 'unsupported' }
  }
  try {
    const snapshot = source.provider
      ? await fetchProviderBalance(source.provider, source.apiKey, signal)
      : await fetchBalance(source.apiKey, signal)
    return {
      label: source.label,
      status: snapshot.isAvailable ? 'ok' : 'insufficient',
      ...(snapshot.amount !== undefined ? { amount: snapshot.amount } : {}),
      ...(snapshot.currency ? { currency: snapshot.currency } : {}),
    }
  } catch (error) {
    if (error instanceof BalanceUnsupportedError) {
      return { label: source.label, status: 'unsupported' }
    }
    return { label: source.label, status: 'error' }
  }
}

/**
 * 应用内唯一的余额轮询入口：模型、提供商或 Key 变化时立刻重查，之后按固定间隔轮询。
 * 每个 tick 重新解析当前模型，避免切模型后还拿上一个提供的 Key 去查。
 */
export const useBalancePolling = () => {
  const spectrumEnabled = useSettings((state) => state.spectrumEnabled)
  const apiKey = useSettings((state) => state.apiKey)
  const activeId = useSpectrum((state) => state.activeModelId)
  const providers = useSpectrum((state) => state.providers)
  const models = useSpectrum((state) => state.models)
  const check = useBalance((state) => state.check)
  const signature = signatureOf(currentSource())

  useEffect(() => {
    const { reset } = useBalance.getState()
    reset()
    let stopped = false
    // 打开或刷新页面先查一次，不因标签页在后台而跳过
    const run = () => {
      if (stopped || document.visibilityState !== 'visible') {
        return
      }
      const source = currentSource()
      if (source?.canCheck) {
        void check(source)
      }
    }
    // 资源包只看每日额度，不轮询余额
    if (!signature || !currentSource()?.canCheck) {
      return
    }
    run()
    const timer = window.setInterval(run, BALANCE_POLL_INTERVAL)
    const onVisibilityChange = () => {
      if (stopped || document.visibilityState !== 'visible') {
        return
      }
      const { checkedAt } = useBalance.getState()
      if (checkedAt === null || Date.now() - checkedAt >= REFRESH_ON_VISIBLE_AFTER) {
        run()
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      stopped = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [signature, check, spectrumEnabled, apiKey, activeId, providers, models])
}
