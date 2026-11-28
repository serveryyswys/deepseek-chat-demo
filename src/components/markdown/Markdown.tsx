import { memo, useMemo } from 'react'
import type { InlineTool } from '../../services/chat/cursor.js'
import type { Source } from '../../services/chat/view.js'
import { toMdAst } from '../../services/markdown/parse.js'
import { useScrollToBottom } from '../messages/scrollContext.js'
import { InlineToolsContext } from './inlineTools.js'
import { MarkdownAstRenderer } from './MarkdownAstRenderer.js'
import { useThrottleMarkdownRender } from './useThrottleMarkdownRender.js'
import './markdown.css'
import './highlight.css'

/**
 * 渲染链路：节流 → 解析 AST → 渲染。
 * 传入 sources 时把正文里的 [citation:N] 渲染为角标；
 * 传入 cursor（字符位置）时在正文里渲染 AI 光标；
 * 传入 tools 时把正文里的工具标记渲染成行内工具行。
 */
export const Markdown = memo(function Markdown({
  content,
  loading,
  cacheKey,
  className,
  disableLink,
  sources,
  cursor,
  tools,
}: {
  content: string
  loading: boolean
  cacheKey: string
  className?: string
  disableLink: boolean
  sources?: Source[]
  cursor?: number
  tools?: InlineTool[]
}) {
  const scrollToBottom = useScrollToBottom()
  const throttledMarkdown = useThrottleMarkdownRender(content, loading)
  const ast = useMemo(
    () => (throttledMarkdown ? toMdAst(throttledMarkdown, { sources, disableLink, cursor }) : null),
    [throttledMarkdown, sources, disableLink, cursor]
  )
  return ast ? (
    <InlineToolsContext.Provider value={tools ?? []}>
      <MarkdownAstRenderer
        key={cacheKey}
        className={className}
        ast={ast}
        loading={loading}
        onUpdate={scrollToBottom}
      />
    </InlineToolsContext.Provider>
  ) : null
})
