import { useSettings } from '../settings.js'

/**
 * 同一回答累计重新生成/修改输入的上限（官网 regenerate_quota 与 edit_quota，均默认 5）。
 * 官网以分支兄弟数判断：`siblings - 1 >= quota` 即不可再生成；本项目共用同一个值。
 */
export const isRegenerateLimitReached = (versionCount: number): boolean => {
  const { regenerateLimitEnabled, regenerateLimit } = useSettings.getState()
  return regenerateLimitEnabled && Math.max(0, versionCount - 1) >= regenerateLimit
}

/** 最近几次修改输入/重新生成的时间戳，按时间先后排列 */
const requestTimes: number[] = []

/** 丢掉窗口外的记录；窗口调小或调大后都按当前值重新裁剪 */
const pruneBefore = (now: number, windowMs: number) => {
  const start = requestTimes.findIndex((time) => now - time < windowMs)
  if (start === -1) {
    requestTimes.length = 0
  } else if (start > 0) {
    requestTimes.splice(0, start)
  }
}

/**
 * 修改输入或重新生成前调用：单位时间内次数已达上限时返回 false。
 * 限制关闭时也记录时间，开启后立刻按真实频率生效。
 */
export const tryStartRequest = (): boolean => {
  const { rateLimitEnabled, rateLimitWindow, rateLimitCount } = useSettings.getState()
  const now = Date.now()
  pruneBefore(now, rateLimitWindow * 1000)
  if (rateLimitEnabled && requestTimes.length >= rateLimitCount) {
    return false
  }
  requestTimes.push(now)
  return true
}
