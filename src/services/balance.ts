import { useEffect } from 'react'
import { create } from 'zustand'
import { fetchBalance } from './api/balance.js'
import { useSettings } from './settings.js'

/** 余额轮询间隔：与官网一致，20 秒一次 */
export const BALANCE_POLL_INTERVAL = 20_000
/** 切回页面时距上次检查超过该时间才立刻重查，避免来回切页频繁请求 */
const REFRESH_ON_VISIBLE_AFTER = 10_000

export type BalanceStatus = 'idle' | 'checking' | 'ok' | 'insufficient' | 'error'

type BalanceState = {
  status: BalanceStatus
  checkedAt: number | null
  check: (apiKey: string) => Promise<void>
  reset: () => void
}

// 只有最新一次请求能写状态；换 Key 或重置时旧结果直接丢弃
let requestId = 0
let pending: AbortController | null = null

export const useBalance = create<BalanceState>((set, get) => ({
  status: 'idle',
  checkedAt: null,
  check: async (apiKey) => {
    const id = ++requestId
    pending?.abort()
    const controller = new AbortController()
    pending = controller
    // 已有结论时保持原样，避免每轮轮询都让提示闪一下
    if (get().status === 'idle') {
      set({ status: 'checking' })
    }
    try {
      const snapshot = await fetchBalance(apiKey, controller.signal)
      if (id !== requestId) {
        return
      }
      set({ status: snapshot.isAvailable ? 'ok' : 'insufficient', checkedAt: Date.now() })
    } catch {
      if (id !== requestId || controller.signal.aborted) {
        return
      }
      // 网络或鉴权失败不覆盖已有结论，避免误报或误清余额不足提示
      if (get().status !== 'ok' && get().status !== 'insufficient') {
        set({ status: 'error' })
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
    set({ status: 'idle', checkedAt: null })
  },
}))

/** 请求被服务端以余额不足拒绝时，立即切到不足状态，不等下一次轮询 */
export const markBalanceInsufficient = () => {
  useBalance.setState({ status: 'insufficient', checkedAt: Date.now() })
}

/** 一轮请求结束后立刻复查余额：用量会改变余额，不必等下一次轮询 */
export const refreshBalance = () => {
  const { apiKey } = useSettings.getState()
  if (apiKey) {
    void useBalance.getState().check(apiKey)
  }
}

/** 应用内唯一的余额轮询入口：Key 变化时立刻重查，之后按固定间隔轮询 */
export const useBalancePolling = () => {
  const apiKey = useSettings((state) => state.apiKey)
  const check = useBalance((state) => state.check)

  useEffect(() => {
    const { reset } = useBalance.getState()
    reset()
    if (!apiKey) {
      return
    }
    let stopped = false
    // 打开或刷新页面先查一次，不因标签页在后台而跳过
    void check(apiKey)
    const run = () => {
      if (stopped || document.visibilityState !== 'visible') {
        return
      }
      void check(apiKey)
    }
    const timer = window.setInterval(run, BALANCE_POLL_INTERVAL)
    const onVisibilityChange = () => {
      if (stopped || document.visibilityState !== 'visible') {
        return
      }
      const { checkedAt } = useBalance.getState()
      if (checkedAt === null || Date.now() - checkedAt >= REFRESH_ON_VISIBLE_AFTER) {
        void check(apiKey)
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      stopped = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [apiKey, check])
}
