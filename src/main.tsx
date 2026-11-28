import { createRoot } from 'react-dom/client'
import { App } from './app/App.js'
import { setupTheme } from './app/theme.js'
import { toggleDebugMode } from './services/debug.js'
import { ensureKatex } from './services/markdown/katex.js'
import './app/theme.css'
import './app/global.css'

ensureKatex()
setupTheme()

// 控制台命令：chatDemoDebug() 开启/关闭调试模式，开启后设置里才显示恢复入口
;(window as Window & { chatDemoDebug?: () => void }).chatDemoDebug = toggleDebugMode

createRoot(document.getElementById('root') as HTMLElement).render(<App />)
