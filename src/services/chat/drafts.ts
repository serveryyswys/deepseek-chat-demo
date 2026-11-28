import { create } from 'zustand'
import type { TranslationMessage } from '../../i18n/index.js'
import { createId } from '../../utils/id.js'
import {
  cancelUpload,
  isImage,
  resolveMimeType,
  uploadAttachment,
  validateFiles,
  type UploadTask,
} from '../attachments.js'
import type { FileAttachment } from './types.js'

export type DraftAttachment = {
  /** 本地标识，也是 IndexedDB 原件与上传任务的 key */
  id: string
  /** 新选择/粘贴的原件；编辑时从历史消息还原的附件没有原件 */
  file: File | null
  isImage: boolean
  /** 编辑提问时还原的已上传附件，不需要重新上传 */
  existing?: FileAttachment
  /** 过长粘贴转成的文本文件，保留原文供「粘贴原文至输入框」还原 */
  pasteText?: string
}

type Draft = { text: string; attachments: DraftAttachment[] }

export const EMPTY_DRAFT: Draft = { text: '', attachments: [] }

/** 草稿只保存在本次页面的内存中，独立于会话详情缓存；null 是新对话的草稿。 */
export const useDrafts = create<{ drafts: Map<string | null, Draft> }>(() => ({
  drafts: new Map(),
}))

export const getDraft = (sessionId: string | null): Draft =>
  useDrafts.getState().drafts.get(sessionId) ?? EMPTY_DRAFT

const updateDraft = (sessionId: string | null, update: (draft: Draft) => Draft) =>
  useDrafts.setState((state) => {
    const draft = update(state.drafts.get(sessionId) ?? EMPTY_DRAFT)
    const drafts = new Map(state.drafts)
    if (draft.text || draft.attachments.length > 0) {
      drafts.set(sessionId, draft)
    } else {
      drafts.delete(sessionId)
    }
    return { drafts }
  })

export const setDraftText = (sessionId: string | null, text: string) =>
  updateDraft(sessionId, (draft) => ({ ...draft, text }))

const upload = (attachment: DraftAttachment, apiKey: string) => {
  if (!attachment.file) {
    return
  }
  // 上传任务负责记录错误，输入框的附件卡片展示失败及重试入口。
  void uploadAttachment(
    apiKey,
    attachment.id,
    attachment.file,
    attachment.file.name,
    attachment.isImage
  ).catch(() => {})
}

/** 编辑提问时把原消息附件放进草稿：已上传，可直接删除或随编辑发送。 */
export const seedDraftAttachments = (sessionId: string | null, files: FileAttachment[]) =>
  updateDraft(sessionId, () => ({
    text: getDraft(sessionId).text,
    attachments: files.map(
      (file): DraftAttachment => ({
        id: file.id,
        file: null,
        isImage: file.isImage,
        existing: file,
      })
    ),
  }))

/** 整批校验通过后才加入草稿并开始上传。 */
export const addDraftFiles = (
  sessionId: string | null,
  files: File[],
  apiKey: string
): TranslationMessage | null => {
  if (files.length === 0) {
    return null
  }
  const error = validateFiles(files, getDraft(sessionId).attachments.length)
  if (error) {
    return error
  }
  const added = files.map(
    (file): DraftAttachment => ({
      id: createId(),
      file,
      isImage: isImage(resolveMimeType(file)),
    })
  )
  updateDraft(sessionId, (draft) => ({ ...draft, attachments: [...draft.attachments, ...added] }))
  added.forEach((attachment) => upload(attachment, apiKey))
  return null
}

export const retryDraftAttachment = (
  sessionId: string | null,
  attachmentId: string,
  apiKey: string
) => {
  const attachment = getDraft(sessionId).attachments.find((item) => item.id === attachmentId)
  if (attachment?.file) {
    upload(attachment, apiKey)
  }
}

/** 发送按钮和实际提交共用规则：有内容，且全部附件已上传成功。 */
export const prepareDraftMessage = (draft: Draft, tasks: Record<string, UploadTask>) => {
  const text = draft.text.trim()
  if (!text && draft.attachments.length === 0) {
    return null
  }
  const files: (FileAttachment & { serverId: string; blob?: File })[] = []
  for (const attachment of draft.attachments) {
    // 编辑还原的历史附件已经有 serverId，无需上传
    if (attachment.existing) {
      // 历史附件可能从未上传成功（导入数据），这类仍按草稿上传处理
      if (!attachment.existing.serverId) {
        return null
      }
      files.push({ ...attachment.existing, serverId: attachment.existing.serverId })
      continue
    }
    const file = attachment.file
    const task = tasks[attachment.id]
    if (!file || task?.status !== 'done' || !task.serverId) {
      return null
    }
    files.push({
      id: attachment.id,
      serverId: task.serverId,
      name: file.name,
      size: file.size,
      isImage: attachment.isImage,
      mimeType: resolveMimeType(file),
      blob: file,
    })
  }
  return { text, files }
}

/** 超过这个字符数的纯文本粘贴会转成 txt 附件，与官方的默认阈值一致 */
export const PASTE_TEXT_FILE_LIMIT = 2000

const PASTE_NAME_LIMIT = 50
/** 文件名里不允许出现的字符，与官方一致（另有控制字符按码点过滤） */
const INVALID_NAME_CHARS = '\\/:*?"<>|'

const cleanPasteName = (value: string) =>
  Array.from(value)
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0
      return code >= 32 && code !== 127 && !INVALID_NAME_CHARS.includes(char)
    })
    .join('')

/** 用粘贴内容的首行做文件名：超长截断、去掉非法字符，空内容用兜底名 */
export const pasteFileName = (text: string, fallback: string): string => {
  const lineEnd = text.search(/[\r\n]/)
  let firstLine = lineEnd === -1 ? text : text.slice(0, lineEnd)
  if (firstLine.length > PASTE_NAME_LIMIT) {
    firstLine = Array.from(firstLine).slice(0, PASTE_NAME_LIMIT).join('')
  }
  const name = cleanPasteName(firstLine).replace(/\s+/g, ' ').trim()
  return `${name || fallback}.txt`
}

/** 过长粘贴按普通附件上传，同时记住原文以便还原到输入框 */
export const addPastedTextFile = (
  sessionId: string | null,
  text: string,
  fallbackName: string,
  apiKey: string
): TranslationMessage | null => {
  const file = new File([text], pasteFileName(text, fallbackName), {
    type: 'text/plain;charset=utf-8',
  })
  const error = validateFiles([file], getDraft(sessionId).attachments.length)
  if (error) {
    return error
  }
  const attachment: DraftAttachment = {
    id: createId(),
    file,
    isImage: false,
    pasteText: text,
  }
  updateDraft(sessionId, (draft) => ({
    ...draft,
    attachments: [...draft.attachments, attachment],
  }))
  upload(attachment, apiKey)
  return null
}

export const removeDraftAttachment = (sessionId: string | null, attachmentId: string) => {
  const attachment = getDraft(sessionId).attachments.find((item) => item.id === attachmentId)
  if (!attachment) {
    return
  }
  if (attachment.file) {
    cancelUpload(attachment.id)
  }
  updateDraft(sessionId, (draft) => ({
    ...draft,
    attachments: draft.attachments.filter((item) => item.id !== attachmentId),
  }))
}

/** 发送成功后原件与 serverId 已交给会话，保留上传完成态。 */
export const clearSentDraft = (sessionId: string | null) => {
  updateDraft(sessionId, () => EMPTY_DRAFT)
}

/** 删除会话或替换历史成功后，释放尚未发送的草稿及上传任务。 */
export const clearDraft = (sessionId: string | null) => {
  getDraft(sessionId).attachments.forEach((attachment) => {
    if (attachment.file) {
      cancelUpload(attachment.id)
    }
  })
  updateDraft(sessionId, () => EMPTY_DRAFT)
}

export const clearAllDrafts = () => {
  for (const draft of useDrafts.getState().drafts.values()) {
    draft.attachments.forEach((attachment) => {
      if (attachment.file) {
        cancelUpload(attachment.id)
      }
    })
  }
  useDrafts.setState({ drafts: new Map() })
}
