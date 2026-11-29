import { useEffect } from 'react'
import { useChatStore } from '../chat/store.js'
import { useSettings } from '../settings.js'
import { syncNow, useSyncStatus } from './index.js'

/** 本机有改动后延迟多久再同步：合并连续编辑，避免每敲一次就写一次云端 */
const DIRTY_DELAY = 4000
/** 被动触发（切回窗口、本机改动）两次之间至少隔这么久，刚同步过就不再整库重扫 */
const AUTO_GAP = 20_000

/**
 * 协同存储的定时同步：会话启动时先合并推送、再拉取，之后每隔 N 分钟一轮。
 * 任一连接配置变化都会重新计时。
 *
 * 为了让多设备之间尽快看到彼此的会话，另外三处也会触发一轮同步：
 * 本机会话有改动后几秒（把新会话与新消息先推到云端），
 * 页面重新可见或窗口重新获得焦点、网络恢复时（把别的设备刚上传的拉下来）。
 */
export const useSyncSchedule = () => {
  const enabled = useSettings((state) => state.syncEnabled)
  const interval = useSettings((state) => state.syncIntervalMinutes)
  const endpoint = useSettings((state) => state.syncEndpoint)
  const region = useSettings((state) => state.syncRegion)
  const bucket = useSettings((state) => state.syncBucket)
  const accessKey = useSettings((state) => state.syncAccessKey)
  const secretKey = useSettings((state) => state.syncSecretKey)
  const prefix = useSettings((state) => state.syncPrefix)
  const pathStyle = useSettings((state) => state.syncUsePathStyle)

  useEffect(() => {
    if (!enabled || !endpoint || !bucket || !accessKey || !secretKey) {
      return
    }
    void syncNow()
    const timer = window.setInterval(() => void syncNow(), Math.max(1, interval) * 60_000)

    let dirty: number | undefined
    /** 被动触发：正在同步或刚同步过就跳过，避免每次切回窗口都整库重扫一遍 */
    const auto = () => {
      const status = useSyncStatus.getState()
      if (status.syncing) {
        return
      }
      if (status.lastSyncAt && Date.now() - status.lastSyncAt < AUTO_GAP) {
        return
      }
      void syncNow()
    }
    // 拉取回写会更新列表；那一段在同步过程中发生，跳过以免自我触发
    const unsubscribe = useChatStore.subscribe((state, previous) => {
      if (state.sessions === previous.sessions || useSyncStatus.getState().syncing) {
        return
      }
      window.clearTimeout(dirty)
      dirty = window.setTimeout(auto, DIRTY_DELAY)
    })

    const refresh = () => {
      if (document.visibilityState === 'visible') {
        auto()
      }
    }
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    document.addEventListener('visibilitychange', refresh)

    return () => {
      window.clearInterval(timer)
      window.clearTimeout(dirty)
      unsubscribe()
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [enabled, interval, endpoint, region, bucket, accessKey, secretKey, prefix, pathStyle])
}
