import clsx from 'clsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconCheckOutline16,
  IconCloseOutline16,
  IconLoadingOutline16,
  IconPanelLeftOutline16,
  IconPinOutline16,
  IconSearchOutline16,
  IconSettingsOutline16,
  IconSlidersOutline16,
  IconTrashOutline16,
  IconWarningOutline16,
  NewChatIcon,
} from '../base/icons.js'
import { setSiderCollapsed } from '../../services/settings.js'
import { groupSessions } from '../../services/chat/sessionGroups.js'
import {
  newChat,
  removeSession,
  setSessionsPinned,
  useChatStore,
} from '../../services/chat/store.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import { Tooltip } from '../base/Tooltip.js'
import { showToast } from '../base/toastState.js'
import { openConversationSearch } from '../search/conversationSearchState.js'
import { useSyncStatus } from '../../services/sync/index.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { closeMobileSider, useMobileSider } from './mobileSiderState.js'
import { SessionItem } from './SessionItem.js'
import styles from './Sider.module.css'

/**
 * 展开的侧边栏：名称与收起按钮、开启新对话、按时间分组的会话列表、底部设置；
 * 移动端放在抽屉里，收起按钮关闭抽屉。
 * 分组标题悬停时出现多选入口，进入选择态后标题变为「选择对话」，
 * 底部换成置顶与删除两个批量操作。
 */
export const Sider = ({ mobile = false }: { mobile?: boolean }) => {
  const t = useTranslate()
  const sessions = useChatStore((state) => state.sessions)
  const activeId = useChatStore((state) => state.activeId)
  /** 协同同步状态：进行中、完成后短暂的完成 / 失败提示，都在底部设置入口右侧 */
  const syncing = useSyncStatus((state) => state.syncing)
  const syncError = useSyncStatus((state) => state.error)
  const [syncResult, setSyncResult] = useState<'finished' | 'failed' | null>(null)
  const wasSyncing = useRef(false)
  const [now, setNow] = useState(Date.now)
  const groups = useMemo(() => groupSessions(sessions, now, t), [sessions, now, t])
  const [deleting, setDeleting] = useState<SessionSummary | null>(null)
  const [deletePending, setDeletePending] = useState(false)
  // 多选管理：整行点击切换选中，底部批量置顶/取消置顶与删除
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [batchConfirm, setBatchConfirm] = useState(false)
  const [batchPending, setBatchPending] = useState(false)
  const [pinPending, setPinPending] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)

  const exitSelect = () => {
    setSelecting(false)
    setSelected(new Set())
    setBatchConfirm(false)
  }

  const startSelect = (id?: string) => {
    setSelecting(true)
    setSelected(new Set(id ? [id] : []))
  }

  const toggleSelected = (id: string) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const selectedSessions = sessions.filter((session) => selected.has(session.id))
  // 选中的全部已置顶时，批量操作变成取消置顶；混合选择统一按置顶处理
  const allPinned =
    selectedSessions.length > 0 && selectedSessions.every((session) => session.pinned)
  const busy = batchPending || pinPending

  const togglePin = async () => {
    if (selected.size === 0) {
      return
    }
    setPinPending(true)
    try {
      await setSessionsPinned([...selected], !allPinned)
    } finally {
      setPinPending(false)
    }
  }

  /** 逐个删除，已删掉的会话不会因为其它失败被回滚 */
  const deleteSelected = async () => {
    const ids = [...selected]
    if (ids.length === 0) {
      return
    }
    setBatchPending(true)
    try {
      const results = await Promise.all(ids.map((id) => removeSession(id)))
      const removed = results.filter(Boolean).length
      if (removed === ids.length) {
        showToast({
          key: 'sessionBatchDeleteSuccessToast',
          params: { count: removed },
        })
      } else {
        showToast({ key: 'sessionDeleteFailed', type: 'error' })
      }
      exitSelect()
    } finally {
      setBatchPending(false)
    }
  }

  // 会话切换（含搜索跳转）后把当前会话滚到可视区域，分组折叠时也能看到位置
  useEffect(() => {
    const list = listRef.current
    if (!list || !activeId) {
      return
    }
    const item = list.querySelector<HTMLElement>(`[data-session-id="${CSS.escape(activeId)}"]`)
    item?.scrollIntoView({ block: 'nearest' })
  }, [activeId, groups])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(timer)
      const time = Date.now()
      setNow(time)
      const midnight = new Date(time).setHours(24, 0, 0, 0)
      timer = setTimeout(refresh, midnight - time)
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refresh()
      }
    }
    refresh()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('focus', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  // 一轮同步结束后短暂显示完成或失败，3 秒后收起
  useEffect(() => {
    if (syncing) {
      wasSyncing.current = true
      setSyncResult(null)
      return
    }
    if (!wasSyncing.current) {
      return
    }
    wasSyncing.current = false
    setSyncResult(syncError ? 'failed' : 'finished')
    const timer = setTimeout(() => setSyncResult(null), 3000)
    return () => clearTimeout(timer)
  }, [syncing, syncError])

  const syncState = syncing ? 'syncing' : syncResult

  return (
    <div className={clsx(styles.sider, mobile && styles.mobile)}>
      <div className={styles.top}>
        <div className={clsx(styles.appName, selecting && styles.batchTitle)}>
          {selecting
            ? selected.size > 0
              ? t('sessionBatchSelectedCount', { count: selected.size })
              : t('sessionBatchSelectChatTitle')
            : t('appName')}
        </div>
        <div className={styles.topActions}>
          {selecting ? (
            <IconButton
              size="m"
              icon={<IconCloseOutline16 />}
              tooltip={t('close')}
              tooltipPlacement="bottom"
              onClick={exitSelect}
            />
          ) : (
            <>
              <IconButton
                size="m"
                icon={<IconSearchOutline16 />}
                tooltip={t('searchConversations')}
                tooltipPlacement="bottom"
                onClick={() => {
                  openConversationSearch()
                  closeMobileSider()
                }}
              />
              <IconButton
                size="m"
                icon={<IconPanelLeftOutline16 />}
                tooltip={t('collapseSiderbarButton')}
                tooltipPlacement="bottom"
                onClick={() => (mobile ? closeMobileSider() : setSiderCollapsed(true))}
              />
            </>
          )}
        </div>
      </div>
      {selecting ? null : (
        <button
          type="button"
          className={styles.newChat}
          onClick={() => {
            newChat()
            closeMobileSider()
          }}
        >
          <span className={styles.newChatIcon}>
            <NewChatIcon />
          </span>
          {t('newChat')}
        </button>
      )}
      <div className={styles.listWrap}>
        {selecting ? null : (
          <Tooltip content={t('sessionBatchEntryTooltip')} placement="bottom">
            <button
              type="button"
              className={styles.listSelect}
              aria-label={t('sessionBatchEntryTooltip')}
              onClick={() => startSelect()}
            >
              <IconSlidersOutline16 />
            </button>
          </Tooltip>
        )}
        <div ref={listRef} className={styles.list}>
          {groups.map((group) => (
            <div key={group.key} className={styles.section}>
              <div className={styles.sectionHeader}>
                <span className={styles.sectionLabel}>{group.label}</span>
              </div>
              {group.sessions.map((session) => (
                <SessionItem
                  key={session.id}
                  session={session}
                  active={session.id === activeId}
                  onDelete={() => setDeleting(session)}
                  onSelectMode={() => startSelect(session.id)}
                  selecting={selecting}
                  selected={selected.has(session.id)}
                  onToggle={() => toggleSelected(session.id)}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className={styles.bottom}>
        {selecting ? (
          <div className={styles.batchActions}>
            <button
              type="button"
              className={styles.batchAction}
              disabled={selected.size === 0 || busy}
              onClick={() => void togglePin()}
            >
              <IconPinOutline16 />
              <span>{allPinned ? t('unpin') : t('pin')}</span>
            </button>
            <button
              type="button"
              className={clsx(styles.batchAction, styles.batchDanger)}
              disabled={selected.size === 0 || busy}
              onClick={() => setBatchConfirm(true)}
            >
              <IconTrashOutline16 />
              <span>{t('delete')}</span>
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              className={styles.settings}
              onClick={() => openSettings('general')}
            >
              <span className={styles.settingsIcon}>
                <IconSettingsOutline16 />
              </span>
              <span className={styles.settingsLabel}>{t('settings')}</span>
            </button>
            {syncState ? (
              <div
                className={clsx(
                  styles.syncStatus,
                  syncState === 'finished' && styles.syncSuccess,
                  syncState === 'failed' && styles.syncFailed
                )}
                role="status"
                aria-live="polite"
              >
                {syncState === 'syncing' ? (
                  <span className={styles.syncSpinner}>
                    <IconLoadingOutline16 />
                  </span>
                ) : syncState === 'finished' ? (
                  <IconCheckOutline16 />
                ) : (
                  <IconWarningOutline16 />
                )}
                <span className={styles.syncText}>
                  {syncState === 'syncing'
                    ? t('siderSyncing')
                    : syncState === 'finished'
                      ? t('siderSynced')
                      : t('siderSyncFailed')}
                </span>
              </div>
            ) : null}
          </>
        )}
      </div>
      {batchConfirm ? (
        <Modal
          title={t('sessionBatchDeleteTitle', { count: selected.size })}
          onClose={() => {
            if (!batchPending) {
              setBatchConfirm(false)
            }
          }}
          footer={
            <>
              <Button
                variant="outlined"
                disabled={batchPending}
                onClick={() => setBatchConfirm(false)}
              >
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={batchPending}
                onClick={() => void deleteSelected()}
              >
                {t('delete')}
              </Button>
            </>
          }
        >
          {t('sessionBatchDeleteDescription')}
        </Modal>
      ) : null}
      {deleting ? (
        <Modal
          title={t('deleteSessionModalContentTitle')}
          onClose={() => {
            if (!deletePending) {
              setDeleting(null)
            }
          }}
          footer={
            <>
              <Button variant="outlined" disabled={deletePending} onClick={() => setDeleting(null)}>
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={deletePending}
                onClick={async () => {
                  setDeletePending(true)
                  try {
                    if (await removeSession(deleting.id)) {
                      setDeleting(null)
                    } else {
                      showToast({ key: 'sessionDeleteFailed', type: 'error' })
                    }
                  } finally {
                    setDeletePending(false)
                  }
                }}
              >
                {t('delete')}
              </Button>
            </>
          }
        >
          {t('deleteSessionWithFilesDescription')}
        </Modal>
      ) : null}
    </div>
  )
}

/** 移动端抽屉：浮在页面上方，点空白区域关闭。 */
export const MobileSider = () => {
  const open = useMobileSider((state) => state.open)
  if (!open) {
    return null
  }
  return (
    <>
      <div className={styles.drawerMask} onClick={closeMobileSider} />
      <div className={styles.drawer}>
        <Sider mobile />
      </div>
    </>
  )
}
