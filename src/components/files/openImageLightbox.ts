import { getFileViewType, isImage } from '../../services/attachments.js'
import { loadFile } from '../../services/chat/db.js'
import type { FileAttachment } from '../../services/chat/types.js'
import { openLightbox, type LightboxImage } from '../base/lightboxState.js'

/**
 * 用消息里的全部图片组成灯箱画廊，点击某张时定位到它。
 * 原件从 IndexedDB 读取并创建临时 blob 地址，关闭灯箱时统一释放。
 */
export const openAttachmentLightbox = async (files: FileAttachment[], activeId: string) => {
  const images = files.filter((file) => isImage(getFileViewType(file.name)))
  const sources = await Promise.all(
    images.map((file) =>
      loadFile(file.id)
        .then((blob) => (blob ? URL.createObjectURL(blob) : null))
        .catch(() => null)
    )
  )
  const loaded: LightboxImage[] = []
  const revoke: string[] = []
  let index = 0
  images.forEach((file, position) => {
    const src = sources[position]
    if (!src) {
      return
    }
    revoke.push(src)
    if (file.id === activeId) {
      index = loaded.length
    }
    loaded.push({ src, alt: file.name })
  })
  if (loaded.length === 0) {
    return
  }
  openLightbox(loaded, index, revoke)
}
