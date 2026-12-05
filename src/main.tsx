import { createRoot } from 'react-dom/client'
import { App } from './app/App.js'
import { setupTheme } from './app/theme.js'
import { toggleDebugMode } from './services/debug.js'
import { seedSpectrum } from './services/spectrum/store.js'
import { seedSpeech } from './services/spectrum/speech.js'
import { useSettings } from './services/settings.js'
import { ensureKatex } from './services/markdown/katex.js'
import './app/theme.css'
import './app/global.css'

ensureKatex()
setupTheme()
// 模型谱已开启时补齐初始提供商（首次开启、或设置从其他设备同步过来）
seedSpectrum()
// 语音条目同理：有 DeepSeek Key 时补 TTS 与 ASR 两条
seedSpeech(useSettings.getState().apiKey)

// 控制台命令：chatDemoDebug() 开启/关闭调试模式，开启后设置里才显示恢复入口
;(window as Window & { chatDemoDebug?: () => void }).chatDemoDebug = toggleDebugMode

createRoot(document.getElementById('root') as HTMLElement).render(<App />)
