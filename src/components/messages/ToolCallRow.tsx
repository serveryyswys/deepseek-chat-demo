import { clsx } from 'clsx'
import type { ReactNode } from 'react'
import { useTranslate } from '../../i18n/index.js'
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

/** 客户端工具行：读取文件 / 正则检索 / 派遣子代理，各自独立图标 */
export const ToolCallRow = ({
  name,
  input,
  status,
  isLast = true,
}: {
  name: string
  input: Record<string, unknown>
  status: 'running' | 'done' | 'failed'
  isLast?: boolean
}) => {
  const t = useTranslate()
  const file = String(input.file ?? '')
  const pattern = String(input.pattern ?? '')
  const prompt = String(input.prompt ?? '')
  const label =
    name === 'read_image'
      ? t('toolImageRead', { image: String(input.image ?? '…') })
      : name === 'generate_image'
        ? t('toolImageGenerate', { prompt: prompt || '…' })
        : name === 'edit_image'
          ? t('toolImageEdit', { prompt: prompt || '…' })
          : name === 'dispatch_subagent'
            ? t('toolSubagent', { task: String(input.task ?? '…') })
            : name === 'grep'
              ? t('toolGrep', { pattern: pattern || '…' })
              : t('toolReadFile', { name: file || '…' })
  const icon =
    name === 'generate_image' || name === 'edit_image' || name === 'read_image' ? (
      <IconImageOutline16 />
    ) : name === 'dispatch_subagent' ? (
      <IconSubagentOutline16 />
    ) : name === 'grep' ? (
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
