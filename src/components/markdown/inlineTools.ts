import { createContext } from 'react'
import type { InlineTool } from '../../services/chat/cursor.js'

/** 正文中间的工具行：Markdown 渲染时按 index 取对应工具 */
export const InlineToolsContext = createContext<InlineTool[]>([])
