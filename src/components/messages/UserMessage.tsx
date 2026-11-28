import { useTranslate } from '../../i18n/index.js'
import clsx from 'clsx'
import { memo, useLayoutEffect, useRef, useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { IconEditOutline16 } from '../base/icons.js'
import { getFileViewType, isImage, useUploads } from '../../services/attachments.js'
import {
  addDraftFiles,
  addPastedTextFile,
  clearDraft,
  EMPTY_DRAFT,
  getDraft,
  PASTE_TEXT_FILE_LIMIT,
  prepareDraftMessage,
  removeDraftAttachment,
  retryDraftAttachment,
  seedDraftAttachments,
  useDrafts,
} from '../../services/chat/drafts.js'
import { loadFile } from '../../services/chat/db.js'
import { editMessage, retryUpload } from '../../services/chat/store.js'
import { isRegenerateLimitReached, tryStartRequest } from '../../services/chat/limits.js'
import { isDailyBudgetExhausted } from '../../services/budget.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import { useSettings } from '../../services/settings.js'
import type { UserMessage as UserMessageType } from '../../services/chat/types.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { showToast } from '../base/toastState.js'
import { ensureApiKey } from '../settings/settingsDialogState.js'
import { DraftAttachments } from '../chatInput/DraftAttachments.js'
import {
  BranchSwitcher,
  type MessageVersions,
  type SelectMessageVersion,
} from './BranchSwitcher.js'
import { MessageFile } from './MessageFile.js'
import { CopyButton } from './CopyButton.js'
import styles from './UserMessage.module.css'

export const UserMessage = memo(function UserMessage({
  sessionId,
  message,
  retryUploadId,
  isFirst,
  isLast,
  busy,
  versions,
  onSelectVersion,
}: {
  sessionId: string
  message: UserMessageType
  /** 回答因补传附件失败可重试时为该回答 id */
  retryUploadId: string | null
  isFirst: boolean
  isLast: boolean
  busy: boolean
  versions: MessageVersions
  onSelectVersion: SelectMessageVersion
}) {
  const t = useTranslate()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(message.content)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const isMobile = useIsMobile()
  // 编辑时的附件走独立草稿，避免和底部输入框的内容互相覆盖
  const editKey = `edit:${sessionId}:${message.id}`
  const editDraft = useDrafts((state) => state.drafts.get(editKey) ?? EMPTY_DRAFT)
  // 附件是否都已就绪：新上传的要等 done，编辑还原的已有 serverId
  const attachmentsReady = useUploads((state) =>
    editDraft.attachments.every((item) => item.existing || state.tasks[item.id]?.status === 'done')
  )
  const canSend =
    !busy && (draft.trim() !== '' || editDraft.attachments.length > 0) && attachmentsReady

  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (editing && textarea) {
      textarea.style.height = 'auto'
      textarea.style.height = `${Math.min(textarea.scrollHeight, 202)}px`
    }
  }, [editing, draft])

  // 进入编辑时把光标放到文本末尾，与官网一致，方便继续补充
  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (editing && textarea) {
      const end = textarea.value.length
      textarea.setSelectionRange(end, end)
    }
  }, [editing])

  /** 编辑框里的粘贴：图片等文件进入附件，过长文本也转成附件，其余按默认行为插入 */
  const pasteFiles = (files: File[]) => {
    if (files.length === 0) {
      return
    }
    const error = addDraftFiles(editKey, files, useSettings.getState().apiKey ?? '')
    if (error) {
      showToast(error)
    }
  }

  /** 过长的纯文本转成 txt 附件；没有 API Key 时返回 false，交给默认粘贴 */
  const pasteLongText = (text: string): boolean => {
    if (text.length <= PASTE_TEXT_FILE_LIMIT) {
      return false
    }
    const apiKey = useSettings.getState().apiKey
    if (!apiKey) {
      return false
    }
    const error = addPastedTextFile(editKey, text, t('pasteTextFileFallbackName'), apiKey)
    if (error) {
      showToast(error)
      return false
    }
    return true
  }

  /** 把粘贴转成的附件还原到编辑框，插到光标处；历史附件按原件读取文本 */
  const restorePaste = async (id: string) => {
    const attachment = getDraft(editKey).attachments.find((item) => item.id === id)
    let text = attachment?.pasteText
    if (!text && attachment?.existing) {
      const blob = await loadFile(attachment.existing.id)
      text = blob ? await blob.text() : undefined
    }
    if (!text) {
      return
    }
    removeDraftAttachment(editKey, id)
    const textarea = textareaRef.current
    const start = Math.min(textarea?.selectionStart ?? draft.length, draft.length)
    const end = Math.min(textarea?.selectionEnd ?? draft.length, draft.length)
    setDraft(draft.slice(0, start) + text + draft.slice(end))
    requestAnimationFrame(() => {
      textarea?.focus({ preventScroll: true })
      const caret = start + text.length
      textarea?.setSelectionRange(caret, caret)
    })
    showToast({ key: 'pasteTextFileRestoredToast' })
  }

  const sendEdit = () => {
    if (!canSend || !ensureApiKey()) {
      return
    }
    // 编辑与重新生成共用同一份次数上限，提示文案按场景区分
    if (isRegenerateLimitReached(versions.ids.length)) {
      showToast(t('editQuotaExceededToast'))
      return
    }
    if (isDailyBudgetExhausted()) {
      showToast(t('dailyLimitToast'))
      return
    }
    // 编辑框文本是组件本地状态，草稿里只保存附件；合并后再校验附件是否就绪
    const { attachments } = getDraft(editKey)
    const prepared = prepareDraftMessage({ text: draft, attachments }, useUploads.getState().tasks)
    if (!prepared) {
      return
    }
    if (!tryStartRequest()) {
      showToast(t('operationTooFastToast'))
      return
    }
    const ok = editMessage(sessionId, message.id, prepared.text, {
      files: prepared.files.map((file) => ({
        id: file.id,
        serverId: file.serverId,
        imageSizeChecked: file.isImage,
        name: file.name,
        size: file.size,
        isImage: file.isImage,
        mimeType: file.mimeType,
      })),
      blobs: prepared.files.flatMap(({ id, blob }) => (blob ? [{ id, blob }] : [])),
    })
    if (ok) {
      stopReadAloud()
      clearDraft(editKey)
      setEditing(false)
    }
  }

  const closeEditor = () => {
    clearDraft(editKey)
    setEditing(false)
  }

  return (
    <div className={clsx(styles.container, isFirst && styles.isFirst)}>
      {!editing && message.files.length > 0 ? (
        <div
          className={clsx(
            styles.files,
            message.files.some((file) => !isImage(getFileViewType(file.name))) &&
              styles.filesWithDocuments
          )}
        >
          {message.files.map((file) => (
            <MessageFile
              key={file.id}
              file={file}
              gallery={message.files}
              onRetry={retryUploadId ? () => retryUpload(sessionId, retryUploadId) : null}
            />
          ))}
        </div>
      ) : null}
      {editing ? (
        <div className={styles.editor}>
          <DraftAttachments
            items={editDraft.attachments}
            onRetry={(id) => retryDraftAttachment(editKey, id, useSettings.getState().apiKey ?? '')}
            onRemove={(id) => removeDraftAttachment(editKey, id)}
            onRestore={restorePaste}
          />
          <textarea
            ref={textareaRef}
            className={styles.textarea}
            aria-label={t('editMessage')}
            autoFocus
            rows={1}
            value={draft}
            disabled={busy}
            onChange={(event) => setDraft(event.target.value)}
            onPaste={(event) => {
              const files = Array.from(event.clipboardData.files)
              if (files.length > 0) {
                event.preventDefault()
                pasteFiles(files)
                return
              }
              if (pasteLongText(event.clipboardData.getData('text/plain'))) {
                event.preventDefault()
              }
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) {
                return
              }
              if (event.key === 'Escape') {
                closeEditor()
              } else if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !isMobile) {
                event.preventDefault()
                sendEdit()
              }
            }}
          />
          <div className={styles.editorActions}>
            <Button size="s" variant="outlined" onClick={closeEditor}>
              {t('cancel')}
            </Button>
            <Button size="s" disabled={!canSend} onClick={sendEdit}>
              {t('send')}
            </Button>
          </div>
        </div>
      ) : (
        <>
          {message.content ? <div className={styles.bubble}>{message.content}</div> : null}
          <div className={styles.bottom}>
            <div className={clsx(styles.actions, isLast && styles.alwaysShow)}>
              {message.content ? <CopyButton text={message.content} /> : null}
              <IconButton
                icon={<IconEditOutline16 />}
                tooltip={t('editMessage')}
                tooltipPlacement="bottom"
                disabled={busy}
                onClick={() => {
                  setDraft(message.content)
                  // 原消息附件直接还原到同一个草稿里，可删除、可继续粘贴
                  seedDraftAttachments(editKey, message.files)
                  setEditing(true)
                }}
              />
            </div>
            <BranchSwitcher versions={versions} disabled={busy} onSelect={onSelectVersion} />
          </div>
        </>
      )}
    </div>
  )
})
