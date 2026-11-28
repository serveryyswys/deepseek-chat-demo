import type { Node as MdAstNode, Nodes, Parent, RootContent, Root, Text } from 'mdast'
import { findAndReplace } from 'mdast-util-find-and-replace'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { mathFromMarkdown } from 'mdast-util-math'
import { gfm } from 'micromark-extension-gfm'
import { math } from 'micromark-extension-llm-math'
import type { Source } from '../chat/view.js'
import { toolMarkIndex, toolMarkRegex } from '../chat/cursor.js'

/** 正文里的 [citation:N]，已换成对应来源 */
export interface CitationNode extends MdAstNode {
  type: 'citation'
  source: Source
}

/** AI 光标：私有区字符在解析前插到插入点，解析后换成这个节点 */
export interface CursorNode extends MdAstNode {
  type: 'cursor'
}

/** 正文中间的工具行：index 对应 cursor.tools 里的顺序 */
export interface ToolNode extends MdAstNode {
  type: 'tool'
  index: number
}

declare module 'mdast' {
  interface RootContentMap {
    citation: CitationNode
    cursor: CursorNode
    tool: ToolNode
  }

  interface PhrasingContentMap {
    citation: CitationNode
    cursor: CursorNode
    tool: ToolNode
  }
}

const text = (value: string): Text => ({ type: 'text', value })

/** 光标占位字符（Unicode 私用区），正文里不会自然出现 */
const CURSOR_MARK = '\uE000'

/**
 * 解析正文，并把渲染器不单独处理的节点提前换掉，渲染时无需再读原文：
 * - 传入 sources 时，[citation:N] 换成角标节点，找不到来源的直接去掉
 * - 传入 cursor 时在该字符位置插入光标节点
 * - disableLink 时链接只保留文字
 * - 删除线保留原样的 ~ 定界符，脚注、引用式链接与定义显示原文
 */
export function toMdAst(
  input: string,
  {
    sources,
    disableLink,
    cursor,
  }: { sources: Source[] | undefined; disableLink: boolean; cursor?: number }
): Root {
  // 标记插在插入点，解析后仍是普通文本节点，再由 findAndReplace 换成光标；
  // 渲染有节流时正文可能比插入点短，按正文末尾显示，避免光标凭空消失
  const at = cursor === undefined ? -1 : Math.min(cursor, input.length)
  const marked = at >= 0 ? input.slice(0, at) + CURSOR_MARK + input.slice(at) : input
  const ast = fromMarkdown(marked, {
    extensions: [
      // codeIndented 语法导致有前导空格的列表无法正常渲染
      { ...gfm(), disable: { null: ['codeIndented'] } },
      math({ singleDollarTextMath: true }),
    ],
    mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
  })
  const sourcesByIndex = new Map((sources ?? []).map((source) => [source.index, source]))
  findAndReplace(
    ast,
    [
      [
        /\[citation:(\d+)\]/g,
        (match: string, index: string): CitationNode | string => {
          // 没传来源时原样保留角标文本，避免直接删掉
          if (!sources) {
            return match
          }
          const source = sourcesByIndex.get(Number(index))
          return source ? { type: 'citation' as const, source } : ''
        },
      ],
      [new RegExp(CURSOR_MARK, 'g'), (): CursorNode => ({ type: 'cursor' })],
      // 工具行标记自带序号，直接取回对应工具，正文顺序与工具顺序无关
      [
        toolMarkRegex(),
        (match: string): ToolNode => ({ type: 'tool', index: toolMarkIndex(match) }),
      ],
    ],
    { ignore: ['linkReference'] }
  )
  const raw = (node: Nodes) =>
    marked
      .slice(node.position?.start.offset, node.position?.end.offset)
      .replaceAll(CURSOR_MARK, '')
      .replace(toolMarkRegex(), '')
  // 先处理子节点，再按需把当前节点换成若干节点
  const simplify = (node: Nodes): Nodes[] => {
    if ('children' in node) {
      ;(node as Parent).children = node.children.flatMap(simplify) as RootContent[]
    }
    switch (node.type) {
      case 'link':
        return disableLink ? node.children : [node]
      case 'delete': {
        // 解析器保证首尾定界符等长
        const delimiter = raw(node).match(/^~+/)?.[0] ?? ''
        return [text(delimiter), ...node.children, text(delimiter)]
      }
      case 'footnoteReference':
      case 'imageReference':
      case 'linkReference':
        return [text(raw(node))]
      case 'footnoteDefinition':
      case 'definition':
        return [{ type: 'paragraph', children: [text(raw(node))] }]
      default:
        return [node]
    }
  }
  simplify(ast)
  return ast
}
