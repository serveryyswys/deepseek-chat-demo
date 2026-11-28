import { useEffect } from 'react'
import { useSettings } from '../settings.js'
import { syncNow } from './index.js'

/**
 * 协同存储的定时同步：会话启动时先合并推送、再拉取，之后每隔 N 分钟一轮。
 * 任一连接配置变化都会重新计时。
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
    return () => window.clearInterval(timer)
  }, [enabled, interval, endpoint, region, bucket, accessKey, secretKey, prefix, pathStyle])
}
