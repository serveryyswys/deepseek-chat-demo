import type { Image, Link as LinkNode } from 'mdast'
import { memo, useEffect, useState, type ReactNode } from 'react'
import { loadFile } from '../../services/chat/db.js'
import { openLightbox } from '../base/lightboxState.js'

/** 生成图片在正文里的本机引用前缀，例如 ![生成图片 1](attachment:<id>) */
const ATTACHMENT_PREFIX = 'attachment:'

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

/** 模型生成的图片：从本机附件库取出原件，直接内联展示，点开进灯箱 */
const AttachmentImage = memo(function AttachmentImage({ id, alt }: { id: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    let created: string | null = null
    void loadFile(id)
      .then((blob) => {
        if (!active || !blob) {
          return
        }
        created = URL.createObjectURL(blob)
        setUrl(created)
      })
      .catch(() => undefined)
    return () => {
      active = false
      if (created) {
        URL.revokeObjectURL(created)
      }
    }
  }, [id])
  const label = alt || '生成图片'
  if (!url) {
    return <span className="ds-markdown-image-missing">{label}</span>
  }
  return (
    <img
      className="ds-markdown-image"
      src={url}
      alt={label}
      title={label}
      loading="lazy"
      onClick={() => openLightbox([{ src: url, alt: label }])}
    />
  )
})

/** Markdown 图片在站内灯箱预览；链接文字保留可复制、可中键新窗口打开 */
export function ImageAsLink({ node }: { node: Image }) {
  if (node.url.startsWith(ATTACHMENT_PREFIX)) {
    return <AttachmentImage id={node.url.slice(ATTACHMENT_PREFIX.length)} alt={node.alt ?? ''} />
  }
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
