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

/** 挡板：!内容! 先遮住，点一下再显示 */
export interface SpoilerNode extends MdAstNode {
  type: 'spoiler'
  value: string
}

/** 服务卡片的一条数据 */
export interface CardItem {
  label: string
  value: string
}

/** 服务卡片：<card>{json}</card>，字段都由模型给 */
export interface CardData {
  title: string
  subtitle?: string
  /** Lucide 图标名，如 sun / cloud-rain */
  icon?: string
  items?: CardItem[]
  footer?: string
  /** time 走大号时间 + 表盘，location 走定位排版（不带地图），balance 走余额卡 */
  type?: 'time' | 'location' | 'balance'
  /** 余额卡的金额文本，例如 12.34 */
  amount?: string
  /** 余额卡的币种，例如 CNY */
  currency?: string
  /** 余额卡的状态：ok 表示可用 */
  status?: string
  /** 时间卡的大号时间，形如 17:38 */
  value?: string
  /** 时间卡的备注，如「今天，+1hr」 */
  note?: string
  /** 定位卡的地址 */
  address?: string
  /** 经纬度文本，形如 22.4800, 113.9400 */
  coords?: string
}

export interface CardNode extends MdAstNode {
  type: 'card'
  data: CardData
}

declare module 'mdast' {
  interface RootContentMap {
    citation: CitationNode
    cursor: CursorNode
    tool: ToolNode
    spoiler: SpoilerNode
    card: CardNode
  }

  interface PhrasingContentMap {
    citation: CitationNode
    cursor: CursorNode
    tool: ToolNode
    spoiler: SpoilerNode
    card: CardNode
  }

  // 独占一段的卡片会提升成块级节点，渲染时不再套 <p>
  interface BlockContentMap {
    card: CardNode
  }
}

const text = (value: string): Text => ({ type: 'text', value })

/** 光标占位字符（Unicode 私用区），正文里不会自然出现 */
const CURSOR_MARK = '\uE000'

/** 卡片标签；流式输出时可能只写到一半 */
const CARD_OPEN = '<card'
const CARD_CLOSE = '</card>'
/** 完整卡片：标签之间的内容一律由 JSON 解析器处理 */
const CARD_TAG = /<card(?:\s[^>]*)?>[\s\S]*?<\/card>/gi
/**
 * 卡片占位符：markdown 会把 <card> 与 JSON 拆成 html、text、html 三段，
 * 解析前先整段换成私用区字符，解析后再换回卡片节点。
 */
const CARD_MARK_BASE = 0xe200
/** 每次取一个新实例：带 /g 的正则被复用时会残留 lastIndex */
const cardMarks = () => /[\uE200-\uE2FF]/g

/**
 * 流式输出时卡片可能还没写完：找到未闭合的 <card 就从那里截断，
 * 避免把原始 XML 显示出来；已经闭合的完整卡片留给后面的解析。
 */
const cutUnclosedCard = (input: string): string => {
  const lower = input.toLowerCase()
  let from = 0
  for (;;) {
    const at = lower.indexOf(CARD_OPEN, from)
    if (at < 0) {
      break
    }
    const tagEnd = lower.indexOf('>', at)
    if (tagEnd < 0) {
      return input.slice(0, at)
    }
    const close = lower.indexOf(CARD_CLOSE, tagEnd)
    if (close < 0) {
      return input.slice(0, at)
    }
    from = close + CARD_CLOSE.length
  }
  // 末尾可能只写到 <car、<ca 等前缀
  const max = Math.min(CARD_OPEN.length - 1, input.length)
  for (let length = max; length > 1; length -= 1) {
    if (lower.endsWith(CARD_OPEN.slice(0, length))) {
      return input.slice(0, input.length - length)
    }
  }
  return input
}

const textOf = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : ''

/** <card>{json}</card> → 卡片数据；格式不对就不当卡片，原样显示 */
const parseCard = (source: string): CardData | null => {
  const match = /^<card(?:\s[^>]*)?>\s*([\s\S]*?)\s*<\/card>$/i.exec(source.trim())
  if (!match) {
    return null
  }
  let body: unknown
  try {
    body = JSON.parse(match[1])
  } catch {
    return null
  }
  if (typeof body !== 'object' || body === null) {
    return null
  }
  const record = body as Record<string, unknown>
  const type = textOf(record.type, 20).toLowerCase()
  const title = textOf(record.title, 80)
  // 时间卡可以只给 value，余额卡可以只给金额
  if (!title && type !== 'time' && type !== 'balance') {
    return null
  }
  const data: CardData = { title }
  const subtitle = textOf(record.subtitle, 80)
  if (subtitle) {
    data.subtitle = subtitle
  }
  const icon = textOf(record.icon, 40)
  if (icon) {
    data.icon = icon
  }
  if (Array.isArray(record.items)) {
    const items = record.items
      .flatMap((item) => {
        if (typeof item !== 'object' || item === null) {
          return []
        }
        const row = item as Record<string, unknown>
        const label = textOf(row.label, 24)
        const value = textOf(row.value, 60)
        return label && value ? [{ label, value }] : []
      })
      .slice(0, 8)
    if (items.length > 0) {
      data.items = items
    }
  }
  const footer = textOf(record.footer, 60)
  if (footer) {
    data.footer = footer
  }
  if (type === 'location') {
    data.type = 'location'
    const address = textOf(record.address, 120)
    if (address) {
      data.address = address
    }
    const coords = textOf(record.coords, 40)
    if (coords) {
      data.coords = coords
    }
  } else if (type === 'balance') {
    data.type = 'balance'
    const amount = textOf(record.amount, 24)
    if (amount) {
      data.amount = amount
    }
    const currency = textOf(record.currency, 8)
    if (currency) {
      data.currency = currency
    }
    const status = textOf(record.status, 12).toLowerCase()
    if (status) {
      data.status = status
    }
  } else if (type === 'time') {
    data.type = 'time'
    const value = textOf(record.value, 20)
    if (value) {
      data.value = value
    }
    const note = textOf(record.note, 60)
    if (note) {
      data.note = note
    }
  }
  return data
}

/** 把完整卡片整段换成占位字符，解析后再按序号换回卡片节点 */
const extractCards = (input: string): { text: string; cards: CardData[] } => {
  const cards: CardData[] = []
  const text = input.replace(CARD_TAG, (match) => {
    const data = parseCard(match)
    if (!data) {
      // 格式不对就原样留着，避免把用户内容吞掉
      return match
    }
    cards.push(data)
    return String.fromCharCode(CARD_MARK_BASE + cards.length - 1)
  })
  return { text, cards }
}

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
  // 先截断没写完的卡片，再把完整卡片换成占位字符，最后才交给 markdown 解析
  const withCursor = cutUnclosedCard(
    at >= 0 ? input.slice(0, at) + CURSOR_MARK + input.slice(at) : input
  )
  const { text: marked, cards } = extractCards(withCursor)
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
      // 卡片占位字符换回卡片节点；序号对不上时直接去掉
      [
        cardMarks(),
        (match: string): CardNode | string => {
          const data = cards[match.charCodeAt(0) - CARD_MARK_BASE]
          return data ? { type: 'card' as const, data } : ''
        },
      ],
      // 挡板：!内容!；图片语法 ![alt](url) 的感叹号后面紧跟 [，排除掉
      [
        /!(?!\[)([^!\n]+)!/g,
        (_match: string, inner: string): SpoilerNode => ({
          type: 'spoiler' as const,
          value: inner.trim(),
        }),
      ],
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
      .replace(cardMarks(), '')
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
      case 'paragraph': {
        // 一段里只有一张卡片时提到块级，避免卡片被包进 <p>
        const only = node.children.length === 1 ? node.children[0] : null
        return only?.type === 'card' ? [only] : [node]
      }
      default:
        return [node]
    }
  }
  simplify(ast)
  return ast
}
