import { loadFile } from '../../services/chat/db.js'
import { isTextPreviewable } from '../../services/textFiles.js'
import { showToast } from '../base/toastState.js'
import { useTextPreview } from './textPreviewState.js'

export { isTextPreviewable }

/**
 * 读取附件原始内容并打开预览；草稿传 File，已发送的附件传 IndexedDB 原件 id。
 * 内容全在本地，不做截断，和官网按传输量截断的做法不同。
 */
export const openTextPreview = async (source: File | string, name: string): Promise<void> => {
  try {
    const blob = typeof source === 'string' ? await loadFile(source) : source
    if (!blob) {
      throw new Error('missing file')
    }
    const text = await blob.text()
    useTextPreview.getState().open({ name, text })
  } catch {
    showToast({ key: 'previewFileFail', type: 'error' })
  }
}
