import clsx from 'clsx'
import { memo } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { useUploads, type UploadTask } from '../../services/attachments.js'
import { openLightbox } from '../base/lightboxState.js'
import type { DraftAttachment } from '../../services/chat/drafts.js'
import { IconCloseFill14, IconRefreshOutline16 } from '../base/icons.js'
import { Tooltip } from '../base/Tooltip.js'
import { FileCard } from '../files/FileCard.js'
import { useFileView } from '../files/useFileView.js'
import { isTextPreviewable, openTextPreview } from '../files/textPreview.js'
import styles from './ChatInput.module.css'

const UPLOADING: UploadTask = { status: 'uploading' }

/** 列表只随草稿附件变化更新；每张卡片独立订阅自己的上传状态。 */
export const DraftAttachments = memo(function DraftAttachments({
  items,
  onRetry,
  onRemove,
  onRestore,
}: {
  items: DraftAttachment[]
  onRetry: (id: string) => void
  onRemove: (id: string) => void
  /** 把粘贴转成的文本文件还原成输入框原文 */
  onRestore?: (id: string) => void
}) {
  if (items.length === 0) {
    return null
  }
  return (
    <div className={styles.attachments}>
      {items.map((item) => (
        <AttachmentItem
          key={item.id}
          item={item}
          onRetry={() => onRetry(item.id)}
          onRemove={() => onRemove(item.id)}
          onRestore={() => onRestore?.(item.id)}
        />
      ))}
    </div>
  )
})

/** 输入框里的文件：图片显示缩略图，其余显示文件卡片 */
const AttachmentItem = ({
  item,
  onRetry,
  onRemove,
  onRestore,
}: {
  item: DraftAttachment
  onRetry: () => void
  onRemove: () => void
  onRestore: () => void
}) => {
  const t = useTranslate()
  // 编辑还原的历史附件只有 IndexedDB 原件 id，按 id 读取预览
  const name = item.existing?.name ?? item.file?.name ?? ''
  const { image, url, link } = useFileView(item.existing?.id ?? item.file ?? name, name)
  const task = useUploads((state) => (item.existing ? null : (state.tasks[item.id] ?? UPLOADING)))
  // 编辑还原的历史附件已上传完成，直接按成功态展示
  const status = item.existing ? 'done' : (task?.status ?? 'uploading')
  const error = task?.status === 'error' ? t(task.error.key, task.error.params) : undefined
  // 过大、格式不支持等重试无效的失败只提示原因，需删除后再发送
  const retry = task?.status === 'error' && task.retryable ? onRetry : undefined
  const failed = status === 'error'
  const retryLabel = t('uploadRetry', { message: error ?? t('uploadFileStatusFailed') })
  // 「上传失败」只显示重试图标，其余原因写在图片上：可重试时在图标下方，不可重试时贴底
  const showReason = failed && error !== undefined && error !== t('uploadFileStatusFailed')
  const preview = url ? <img src={url} alt={name} /> : null
  return image && url !== null ? (
    <div
      className={clsx(styles.attachment, failed && styles.attachmentFailed)}
      title={error ?? name}
    >
      {url && status === 'done' && !failed ? (
        <button
          type="button"
          className={styles.previewButton}
          aria-label={name}
          onClick={() => openLightbox([{ src: url, alt: name }])}
        >
          {preview}
        </button>
      ) : (
        preview
      )}
      {status === 'uploading' ? <div className={styles.uploading} /> : null}
      {failed && retry ? (
        <Tooltip content={retryLabel}>
          <button type="button" className={styles.failed} aria-label={retryLabel} onClick={retry}>
            <IconRefreshOutline16 />
            {showReason ? <span className={styles.failedReason}>{error}</span> : null}
          </button>
        </Tooltip>
      ) : null}
      {failed && !retry ? (
        <div className={clsx(styles.failed, styles.failedStatic)} aria-label={error}>
          {showReason ? <span className={styles.failedReason}>{error}</span> : null}
        </div>
      ) : null}
      <button
        type="button"
        className={clsx(styles.remove, failed && !retry && styles.invalidRemove)}
        aria-label={t('delete')}
        onClick={onRemove}
      >
        <IconCloseFill14 />
      </button>
    </div>
  ) : (
    <FileCard
      name={name}
      size={item.existing?.size ?? item.file?.size ?? 0}
      status={status}
      link={link}
      error={error}
      onRetry={retry}
      onRemove={onRemove}
      extraAction={
        item.pasteText || (item.existing && isTextPreviewable(name))
          ? { label: t('pasteTextFileInsertOriginalButton'), onClick: onRestore }
          : undefined
      }
      onPreview={
        isTextPreviewable(name)
          ? () => void openTextPreview(item.existing?.id ?? item.file ?? name, name)
          : undefined
      }
    />
  )
}
