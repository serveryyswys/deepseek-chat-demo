import { zipSync } from 'fflate'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import * as db from '../../services/chat/db.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { Select } from '../base/Select.js'
import { openLightbox } from '../base/lightboxState.js'
import { showToast } from '../base/toastState.js'
import styles from './GallerySettings.module.css'

type Origin = 'user' | 'generated' | 'network'
type Item = {
  id: string
  url: string
  name: string
  size: number
  createdAt: number
  origin: Origin
}

/** 模型从网址下载的图统一叫 web-…，据此与用户上传、生成图区分 */
const NETWORK_NAME = /^web-\d/i

type Filter = 'all' | Origin
type Sort = 'new' | 'old'

/** 同一附件被多处引用时取更「重」的来源：生成 > 网络下载 > 用户上传 */
const originRank = (origin: Origin): number =>
  origin === 'generated' ? 2 : origin === 'network' ? 1 : 0

/** 筛选与角标共用的来源文案 */
const ORIGIN_LABELS = {
  all: 'galleryFilterAll',
  user: 'galleryFilterUser',
  generated: 'galleryFilterGenerated',
  network: 'galleryFilterNetwork',
} as const

/** 图库：本机全部图片原件，支持筛选、排序、多选下载 ZIP 与右键操作 */
export const GallerySettings = () => {
  const t = useTranslate()
  const [items, setItems] = useState<Item[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>('new')
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  /** 多选态：默认普通浏览，点「选择」后才出现复选框并支持批量操作 */
  const [selecting, setSelecting] = useState(false)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const urls = useRef<string[]>([])

  const reload = useCallback(async () => {
    setLoading(true)
    try {
      const [files, sessions] = await Promise.all([db.loadImageFiles(), db.loadAllSessions()])
      const meta = new Map<string, { name: string; createdAt: number; origin: Origin }>()
      for (const session of sessions) {
        for (const message of session.messages) {
          for (const file of message.files ?? []) {
            const origin: Origin = NETWORK_NAME.test(file.name)
              ? 'network'
              : message.role === 'assistant'
                ? 'generated'
                : 'user'
            const previous = meta.get(file.id)
            meta.set(file.id, {
              name: file.name,
              createdAt: Math.max(previous?.createdAt ?? 0, message.createdAt),
              // 同一附件被多处引用时按更明确的来源处理
              origin:
                previous && originRank(previous.origin) > originRank(origin)
                  ? previous.origin
                  : origin,
            })
          }
        }
      }
      urls.current.forEach((url) => URL.revokeObjectURL(url))
      urls.current = []
      setItems(
        files.map((file) => {
          const url = URL.createObjectURL(file.blob)
          urls.current.push(url)
          const info = meta.get(file.id)
          return {
            id: file.id,
            url,
            name: info?.name ?? `…${file.id.slice(-8)}`,
            size: file.blob.size,
            createdAt: info?.createdAt ?? 0,
            origin: info?.origin ?? 'generated',
          }
        })
      )
      setSelected(new Set())
      setSelecting(false)
    } finally {
      setLoading(false)
    }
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

  const shown = useMemo(() => {
    const list = items.filter((item) => filter === 'all' || item.origin === filter)
    return [...list].sort((a, b) =>
      sort === 'new' ? b.createdAt - a.createdAt : a.createdAt - b.createdAt
    )
  }, [items, filter, sort])

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })

  const allShownSelected = shown.length > 0 && shown.every((item) => selected.has(item.id))

  const toggleAll = () =>
    setSelected((current) => {
      if (allShownSelected) {
        const next = new Set(current)
        for (const item of shown) {
          next.delete(item.id)
        }
        return next
      }
      const next = new Set(current)
      for (const item of shown) {
        next.add(item.id)
      }
      return next
    })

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

  const downloadZip = async () => {
    if (selected.size === 0) {
      return
    }
    setBusy(true)
    try {
      const entries: Record<string, Uint8Array> = {}
      let index = 0
      for (const item of items.filter((entry) => selected.has(entry.id))) {
        const blob = await db.loadFile(item.id)
        if (!blob) {
          continue
        }
        index += 1
        const ext = item.name.includes('.') ? item.name.slice(item.name.lastIndexOf('.')) : '.png'
        entries[`${String(index).padStart(3, '0')}${ext}`] = new Uint8Array(
          await blob.arrayBuffer()
        )
      }
      const zipped = zipSync(entries, { level: 0 })
      const url = URL.createObjectURL(new Blob([zipped], { type: 'application/zip' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `gallery-${Date.now()}.zip`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      showToast(t('galleryZipDone', { count: index }))
    } catch {
      showToast(t('galleryZipFailed'))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (ids: string[]) => {
    setBusy(true)
    try {
      const removed = new Set(ids)
      await db.deleteFiles(ids)
      await db.removeMissingFiles(ids)
      const sessions = await db.loadAllSessions()
      const changed = sessions.flatMap((session) => {
        const messages = session.messages.map((message) =>
          (message.files ?? []).some((file) => removed.has(file.id))
            ? { ...message, files: (message.files ?? []).filter((file) => !removed.has(file.id)) }
            : message
        )
        return messages.some((message, index) => message !== session.messages[index])
          ? [{ ...session, messages }]
          : []
      })
      if (changed.length) {
        await db.saveSessions(changed)
      }
      setConfirmDelete(null)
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
      <div className={styles.titleRow}>
        <h3 className={styles.title}>
          {t('galleryTitle')}
          {loading ? null : <span className={styles.count}>{shown.length}</span>}
        </h3>
        <Select
          ariaLabel={t('gallerySort')}
          value={sort}
          options={[
            { value: 'new', label: t('gallerySortNew') },
            { value: 'old', label: t('gallerySortOld') },
          ]}
          onChange={(value) => setSort(value === 'old' ? 'old' : 'new')}
        />
      </div>
      <div className={styles.toolbar}>
        <div className={styles.filters}>
          {(['all', 'user', 'generated', 'network'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={`${styles.filter} ${filter === value ? styles.filterActive : ''}`}
              onClick={() => setFilter(value)}
            >
              {t(ORIGIN_LABELS[value])}
            </button>
          ))}
        </div>
        <div className={styles.actions}>
          {selecting ? (
            <>
              <label className={styles.selectAll}>
                <input type="checkbox" checked={allShownSelected} onChange={toggleAll} />
                {t('gallerySelectAll')}
              </label>
              <span className={styles.selected}>
                {t('gallerySelectedCount', { count: selected.size })}
              </span>
              <Button
                variant="outlined"
                size="s"
                disabled={busy || selected.size === 0}
                onClick={() => void downloadZip()}
              >
                {t('galleryDownloadZip')}
              </Button>
              <Button
                variant="dangerOutlined"
                size="s"
                disabled={busy || selected.size === 0}
                onClick={() => setConfirmDelete([...selected])}
              >
                {t('galleryDelete')}
              </Button>
              <Button
                variant="outlined"
                size="s"
                disabled={busy}
                onClick={() => {
                  setSelected(new Set())
                  setSelecting(false)
                }}
              >
                {t('cancel')}
              </Button>
            </>
          ) : (
            <Button variant="outlined" size="s" onClick={() => setSelecting(true)}>
              {t('gallerySelectMode')}
            </Button>
          )}
        </div>
      </div>
      <div className={styles.hint}>{t('galleryHint')}</div>
      {loading ? (
        <div className={styles.empty}>{t('galleryLoading')}</div>
      ) : shown.length === 0 ? (
        <div className={styles.empty}>
          {items.length === 0 ? t('galleryEmpty') : t('galleryNoMatch')}
        </div>
      ) : (
        <div className={styles.grid}>
          {shown.map((item) => (
            <div
              key={item.id}
              className={`${styles.card} ${
                item.origin === 'user'
                  ? styles.userCard
                  : item.origin === 'network'
                    ? styles.networkCard
                    : styles.generatedCard
              } ${selected.has(item.id) ? styles.cardSelected : ''} ${
                selecting ? styles.selectingCard : ''
              }`}
              onClick={selecting ? () => toggle(item.id) : undefined}
            >
              <img
                className={styles.thumb}
                src={item.url}
                alt={item.name}
                title={item.name}
                loading="lazy"
                onClick={(event) => {
                  // 卡片本身在多选态也会切换，图片需阻止冒泡避免一次点击切换两次
                  event.stopPropagation()
                  if (selecting) {
                    toggle(item.id)
                  } else {
                    openLightbox([{ src: item.url, alt: item.name }])
                  }
                }}
                onContextMenu={(event) => {
                  event.preventDefault()
                  setMenu({ id: item.id, x: event.clientX, y: event.clientY })
                }}
              />
              {selecting ? (
                <label className={styles.check} onClick={(event) => event.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={selected.has(item.id)}
                    onChange={() => toggle(item.id)}
                    aria-label={item.name}
                  />
                </label>
              ) : null}
              <span className={styles.badge}>{t(ORIGIN_LABELS[item.origin])}</span>
              <span className={styles.name}>{item.name}</span>
            </div>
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
            className={styles.menuItem}
            onClick={() => {
              setSelecting(true)
              toggle(current.id)
              setMenu(null)
            }}
          >
            {selected.has(current.id) ? t('galleryUnselect') : t('gallerySelect')}
          </button>
          <button
            type="button"
            className={`${styles.menuItem} ${styles.menuDanger}`}
            onClick={() => setConfirmDelete([current.id])}
          >
            {t('galleryDelete')}
          </button>
        </div>
      ) : null}
      {confirmDelete ? (
        <Modal
          title={t('galleryDeleteTitle')}
          onClose={() => {
            if (!busy) {
              setConfirmDelete(null)
            }
          }}
          footer={
            <>
              <Button variant="outlined" disabled={busy} onClick={() => setConfirmDelete(null)}>
                {t('cancel')}
              </Button>
              <Button variant="danger" disabled={busy} onClick={() => void remove(confirmDelete)}>
                {t('delete')}
              </Button>
            </>
          }
        >
          {confirmDelete.length > 1
            ? t('galleryDeleteSelectedDescription', { count: confirmDelete.length })
            : t('galleryDeleteDescription')}
        </Modal>
      ) : null}
    </div>
  )
}
