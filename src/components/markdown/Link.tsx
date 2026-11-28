import type { Image, Link as LinkNode } from 'mdast'
import { memo, type ReactNode } from 'react'
import { openLightbox } from '../base/lightboxState.js'

const sanitizeUrl = (url: string) => {
  // 如果URL没有协议，添加默认的https协议
  if (url && !url.match(/^[a-zA-Z]+:\/\//) && !url.startsWith('mailto:')) {
    url = `https://${url}`
  }

  try {
    const parsedUrl = new URL(url)
    if (['http:', 'https:', 'mailto:'].includes(parsedUrl.protocol)) {
      return parsedUrl.toString()
    }
    return undefined
  } catch {
    return undefined
  }
}

export const Link = memo(function Link({
  node,
  children,
}: {
  node: LinkNode
  children: ReactNode
}) {
  // 页内锚点显示链接文字。
  if (node.url.startsWith('#')) {
    return children
  }

  // 邮件地址显示链接文字。
  if (node.url.startsWith('mailto:')) {
    return children
  }

  // URL 解析失败时 href 为空，链接文字仍可显示。
  const href = sanitizeUrl(node.url)

  return (
    <a href={href} title={node.title || undefined} target="_blank" rel="noreferrer">
      {children}
    </a>
  )
})

/** Markdown 图片在站内灯箱预览；链接文字保留可复制、可中键新窗口打开 */
export function ImageAsLink({ node }: { node: Image }) {
  const url = sanitizeUrl(node.url)
  return (
    <a
      href={url}
      title={node.title ?? ''}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => {
        if (!url) {
          return
        }
        event.preventDefault()
        openLightbox([{ src: url, alt: node.alt ?? '' }])
      }}
    >
      {url}
    </a>
  )
}
