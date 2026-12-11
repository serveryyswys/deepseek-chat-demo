import { clsx } from 'clsx'
import type { ReactNode } from 'react'
import { useTranslate } from '../../i18n/index.js'
import type { FileAttachment } from '../../services/chat/types.js'
import {
  IconFileTextOutline16,
  IconImageOutline16,
  IconSearchOutline16,
  IconSubagentOutline16,
} from '../base/icons.js'
import styles from './ReplyArea.module.css'

/**
 * 工具行外壳：左侧图标，右侧可换行的内容。
 * 根元素用 span，方便在 Markdown 段落里内联渲染（光标移动后调用的工具会插在正文中间）。
 */
export const ToolRow = ({
  icon,
  children,
  isLast,
}: {
  icon: ReactNode
  children: ReactNode
  isLast: boolean
}) => (
  <span className={clsx(styles.tool, !isLast && styles.withLine)}>
    <span className={clsx(styles.rowIcon, styles.toolIcon)}>{icon}</span>
    <span className={styles.toolBody}>{children}</span>
  </span>
)

/** 单行摘要：合并换行并截断，避免长提示词把工具行撑成一大段 */
const clip = (value: string, max = 60) => {
  const oneLine = value.replace(/\s+/g, ' ').trim()
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine
}

export const ToolCallRow = ({
  name,
  input,
  status,
  isLast = true,
  files = [],
}: {
  name: string
  input: Record<string, unknown>
  status: 'running' | 'done' | 'failed'
  isLast?: boolean
  /** 当前回答生成/编辑过的图片，用来把 read_image 的附件 id 显示成文件名 */
  files?: FileAttachment[]
}) => {
  const t = useTranslate()
  const file = String(input.file ?? '')
  const pattern = String(input.pattern ?? '')
  const prompt = String(input.prompt ?? '')
  const imageRef = String(input.image ?? '')
  const bare = imageRef.startsWith('attachment:') ? imageRef.slice('attachment:'.length) : imageRef
  const matched = files.find((item) => item.id === bare || item.name === bare)
  const imageName = matched?.name ?? (bare ? `…${bare.slice(-8)}` : '…')
  const label =
    name === 'read' || name === 'read_image'
      ? t('toolImageRead', { image: imageName })
      : name === 'generate_image'
        ? t('toolImageGenerate', { prompt: clip(prompt) || '…' })
        : name === 'edit_image'
          ? t('toolImageEdit', { prompt: clip(prompt) || '…' })
          : name === 'dispatch_subagent'
            ? t('toolSubagent', { task: String(input.task ?? '…') })
            : name === 'web_search'
              ? t('toolWebSearch', { query: clip(String(input.query ?? '')) || '…' })
              : name === 'image_search'
                ? t('toolImageSearch', { query: clip(String(input.query ?? '')) || '…' })
                : name === 'webfetch'
                  ? t('toolWebFetch', { url: clip(String(input.url ?? '')) || '…' })
                  : name === 'query_balance'
                    ? t('toolQueryBalance')
                    : name === 'grep'
                      ? t('toolGrep', { pattern: pattern || '…' })
                      : t('toolReadFile', { name: file || '…' })
  const icon =
    name === 'generate_image' || name === 'edit_image' || name === 'read_image' ? (
      <IconImageOutline16 />
    ) : name === 'dispatch_subagent' ? (
      <IconSubagentOutline16 />
    ) : name === 'grep' ||
      name === 'web_search' ||
      name === 'image_search' ||
      name === 'query_balance' ? (
      <IconSearchOutline16 />
    ) : (
      <IconFileTextOutline16 />
    )
  return (
    <ToolRow icon={icon} isLast={isLast}>
      <span className={clsx(styles.intro, status === 'running' && styles.shimmer)}>{label}</span>
    </ToolRow>
  )
}
