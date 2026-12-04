import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import * as db from '../../services/chat/db.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { openLightbox } from '../base/lightboxState.js'
import { showToast } from '../base/toastState.js'
import styles from './GallerySettings.module.css'

type Item = { id: string; url: string; name: string; size: number }

/** 图库：本机全部图片原件（用户上传的与模型生成的），右键可复制 base64、下载或删除 */
export const GallerySettings = () => {
  const t = useTranslate()
  const [items, setItems] = useState<Item[]>([])
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [deleting, setDeleting] = useState<Item | null>(null)
  const [busy, setBusy] = useState(false)
  const urls = useRef<string[]>([])

  const reload = useCallback(async () => {
    const [files, sessions] = await Promise.all([db.loadImageFiles(), db.loadAllSessions()])
    const names = new Map<string, string>()
    for (const session of sessions) {
      for (const message of session.messages) {
        for (const file of message.files ?? []) {
          names.set(file.id, file.name)
        }
      }
    }
    urls.current.forEach((url) => URL.revokeObjectURL(url))
    urls.current = []
    setItems(
      files.map((file) => {
        const url = URL.createObjectURL(file.blob)
        urls.current.push(url)
        return {
          id: file.id,
          url,
          name: names.get(file.id) ?? `…${file.id.slice(-8)}`,
          size: file.blob.size,
        }
      })
    )
  }, [])

  useEffect(() => {
    void reload()
    return () => {
      urls.current.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [reload])

  // 菜单点任意位置或滚动即关闭
  useEffect(() => {
    if (!menu) {
      return
    }
    const close = () => setMenu(null)
    window.addEventListener('click', close)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [menu])

  const copyBase64 = async (item: Item) => {
    try {
      const blob = await db.loadFile(item.id)
      if (!blob) {
        throw new Error('missing')
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(blob)
      })
      await navigator.clipboard.writeText(dataUrl.slice(dataUrl.indexOf(',') + 1))
      showToast(t('galleryCopied'))
    } catch {
      showToast(t('galleryCopyFailed'))
    }
  }

  const download = (item: Item) => {
    const link = document.createElement('a')
    link.href = item.url
    link.download = item.name
    link.click()
  }

  const remove = async (item: Item) => {
    setBusy(true)
    try {
      await db.deleteFiles([item.id])
      await db.removeMissingFiles([item.id])
      const sessions = await db.loadAllSessions()
      const changed = sessions.flatMap((session) => {
        const messages = session.messages.map((message) =>
          (message.files ?? []).some((file) => file.id === item.id)
            ? { ...message, files: (message.files ?? []).filter((file) => file.id !== item.id) }
            : message
        )
        return messages.some((message, index) => message !== session.messages[index])
          ? [{ ...session, messages }]
          : []
      })
      if (changed.length) {
        await db.saveSessions(changed)
      }
      setDeleting(null)
      await reload()
      showToast(t('galleryDeleted'))
    } catch {
      showToast(t('galleryDeleteFailed'))
    } finally {
      setBusy(false)
    }
  }

  const current = items.find((item) => item.id === menu?.id) ?? null

  return (
    <div className={styles.gallery}>
      <div className={styles.hint}>{t('galleryHint')}</div>
      {items.length === 0 ? (
        <div className={styles.empty}>{t('galleryEmpty')}</div>
      ) : (
        <div className={styles.grid}>
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              className={styles.card}
              title={item.name}
              onClick={() => openLightbox([{ src: item.url, alt: item.name }])}
              onContextMenu={(event) => {
                event.preventDefault()
                setMenu({ id: item.id, x: event.clientX, y: event.clientY })
              }}
            >
              <img className={styles.thumb} src={item.url} alt={item.name} loading="lazy" />
              <span className={styles.name}>{item.name}</span>
            </button>
          ))}
        </div>
      )}
      {menu && current ? (
        <div
          className={styles.menu}
          style={{ left: menu.x, top: menu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className={styles.menuItem}
            onClick={() => openLightbox([{ src: current.url, alt: current.name }])}
          >
            {t('galleryOpen')}
          </button>
          <button
            type="button"
            className={styles.menuItem}
            onClick={() => void copyBase64(current)}
          >
            {t('galleryCopyBase64')}
          </button>
          <button type="button" className={styles.menuItem} onClick={() => download(current)}>
            {t('galleryDownload')}
          </button>
          <button
            type="button"
            className={`${styles.menuItem} ${styles.menuDanger}`}
            onClick={() => setDeleting(current)}
          >
            {t('galleryDelete')}
          </button>
        </div>
      ) : null}
      {deleting ? (
        <Modal
          title={t('galleryDeleteTitle')}
          onClose={() => {
            if (!busy) {
              setDeleting(null)
            }
          }}
          footer={
            <>
              <Button variant="outlined" disabled={busy} onClick={() => setDeleting(null)}>
                {t('cancel')}
              </Button>
              <Button variant="danger" disabled={busy} onClick={() => void remove(deleting)}>
                {t('delete')}
              </Button>
            </>
          }
        >
          {t('galleryDeleteDescription')}
        </Modal>
      ) : null}
    </div>
  )
}
