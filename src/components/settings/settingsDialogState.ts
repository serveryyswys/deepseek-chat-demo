import { create } from 'zustand'
import { useSettings } from '../../services/settings.js'
import { providerNeedsKey } from '../../services/spectrum/auth.js'
import { activeModel } from '../../services/spectrum/store.js'

/** 设置弹窗的分组：模型谱 / 通用设置 / 模型参数 / 扩展功能 / 图片生成 / 图库 / 协同存储 / 数据管理 / 关于 */
export type SettingsSection =
  | 'general'
  | 'spectrum'
  | 'subagent'
  | 'params'
  | 'extensions'
  | 'image'
  | 'gallery'
  | 'sync'
  | 'data'
  | 'about'

/** 设置弹窗：侧边栏底部、没有 API Key 时的操作与 401 提示都可以打开；section 为打开时选中的分组 */
export const useSettingsDialog = create(() => ({
  open: false,
  section: 'general' as SettingsSection,
}))

export const openSettings = (section: SettingsSection) =>
  useSettingsDialog.setState({ open: true, section })

export const closeSettings = () => useSettingsDialog.setState({ open: false })

/**
 * 是否已经有可用的密钥：内置接口看对话 API Key，
 * 模型谱看当前选中模型所在提供商是否已填自己的 Key。
 */
export const ensureApiKey = () => {
  const settings = useSettings.getState()
  if (settings.spectrumEnabled) {
    const active = activeModel()
    // 本机服务（Ollama）不需要 Key，不能因此把人送去模型谱设置页
    if (active && (!providerNeedsKey(active.provider) || active.apiKey)) {
      return true
    }
  } else if (settings.apiKey) {
    return true
  }
  openSettings(settings.spectrumEnabled ? 'spectrum' : 'data')
  return false
}
