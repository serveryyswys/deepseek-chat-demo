import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import { IconChevronRightOutline14, IconCloseOutline16 } from './icons.js'
import { closeLightbox, stepLightbox, useLightbox } from './lightboxState.js'
import styles from './ImageLightbox.module.css'

/** 站内图片灯箱：遮罩预览，支持左右切换、Esc 关闭 */
export const ImageLightbox = () => {
  const t = useTranslate()
  const open = useLightbox((state) => state.open)
  const images = useLightbox((state) => state.images)
  const index = useLightbox((state) => state.index)

  useEffect(() => {
    if (!open) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeLightbox()
      } else if (event.key === 'ArrowLeft') {
        stepLightbox(-1)
      } else if (event.key === 'ArrowRight') {
        stepLightbox(1)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open])

  if (!open || images.length === 0) {
    return null
  }
  const current = images[Math.min(index, images.length - 1)]
  return createPortal(
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label={t('imagePreview')}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          closeLightbox()
        }
      }}
    >
      <button
        type="button"
        className={styles.close}
        aria-label={t('close')}
        onClick={closeLightbox}
      >
        <IconCloseOutline16 />
      </button>
      {images.length > 1 ? (
        <button
          type="button"
          className={clsx(styles.nav, styles.prev)}
          aria-label={t('previousImage')}
          onClick={() => stepLightbox(-1)}
        >
          <IconChevronRightOutline14 />
        </button>
      ) : null}
      <img className={styles.image} src={current.src} alt={current.alt} />
      {images.length > 1 ? (
        <>
          <button
            type="button"
            className={clsx(styles.nav, styles.next)}
            aria-label={t('nextImage')}
            onClick={() => stepLightbox(1)}
          >
            <IconChevronRightOutline14 />
          </button>
          <div className={styles.counter}>
            {index + 1} / {images.length}
          </div>
        </>
      ) : null}
    </div>,
    document.body
  )
}
