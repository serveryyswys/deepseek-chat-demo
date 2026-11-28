/** 调试模式开关：控制台执行 chatDemoDebug() 切换，只有调试模式下才显示恢复入口 */
const KEY = 'chat-demo:debug'

export const isDebugMode = (): boolean => {
  try {
    return localStorage.getItem(KEY) === 'true'
  } catch {
    return false
  }
}

export const toggleDebugMode = (): void => {
  try {
    if (isDebugMode()) {
      localStorage.removeItem(KEY)
    } else {
      localStorage.setItem(KEY, 'true')
    }
    location.reload()
  } catch {
    // 存储不可用时不切换，避免刷新后状态丢失
  }
}
