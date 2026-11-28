import clsx from 'clsx'
import { memo, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconCheckOutline16,
  IconEditOutline16,
  IconEllipsisOutline16,
  IconPinOutline16,
  IconSlidersOutline16,
  IconTrashOutline16,
} from '../base/icons.js'
import { renameSession, selectSession, setSessionsPinned } from '../../services/chat/store.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { ContextMenu } from '../base/ContextMenu.js'
import { IconButton } from '../base/IconButton.js'
import { Menu, type MenuOption } from '../base/Menu.js'
import { closeMobileSider } from './mobileSiderState.js'
import styles from './SessionItem.module.css'

export const SessionItem = memo(function SessionItem({
  session,
  active,
  onDelete,
  onSelectMode,
  selecting = false,
  selected = false,
  onToggle,
}: {
  session: SessionSummary
  active: boolean
  onDelete: () => void
  /** 「多选」入口：带上本会话进入选择态 */
  onSelectMode: () => void
  /** 多选模式：点击整行切换选中，不再进入会话 */
  selecting?: boolean
  selected?: boolean
  onToggle?: () => void
}) {
  const t = useTranslate()
  const [editing, setEditing] = useState(false)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const displayTitle = session.title || t('untitledChat')

  if (editing) {
    const finish = (title: string) => {
      setEditing(false)
      if (title.trim() && title.trim() !== displayTitle) {
        renameSession(session.id, title.trim())
      }
    }
    return (
      <input
        className={styles.renameInput}
        defaultValue={displayTitle}
        autoFocus
        onFocus={(event) => event.target.select()}
        onBlur={(event) => finish(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            finish(event.currentTarget.value)
          } else if (event.key === 'Escape') {
            setEditing(false)
          }
        }}
      />
    )
  }

  const options: MenuOption[] = [
    {
      key: 'rename',
      label: t('sessionItemMenuRenameOption'),
      icon: <IconEditOutline16 />,
      onSelect: () => setEditing(true),
    },
    {
      key: 'pin',
      label: session.pinned ? t('unpin') : t('pin'),
      icon: <IconPinOutline16 />,
      onSelect: () => void setSessionsPinned([session.id], !session.pinned),
    },
    {
      key: 'select',
      label: t('sessionItemMenuSelectOption'),
      icon: <IconSlidersOutline16 />,
      onSelect: onSelectMode,
    },
    {
      key: 'delete',
      label: t('delete'),
      icon: <IconTrashOutline16 />,
      danger: true,
      onSelect: onDelete,
    },
  ]

  return (
    <div
      className={clsx(styles.item, active && styles.active, selected && styles.selected)}
      data-session-id={session.id}
      onClick={() => {
        if (selecting) {
          onToggle?.()
          return
        }
        selectSession(session.id)
        closeMobileSider()
      }}
      onContextMenu={(event) => {
        // 多选模式整行只负责切换选中，不再弹菜单
        if (selecting) {
          return
        }
        event.preventDefault()
        setMenuAt({ x: event.clientX, y: event.clientY })
      }}
    >
      {selecting ? (
        <span className={styles.checkbox} data-checked={selected ? '1' : '0'} aria-hidden>
          {selected ? <IconCheckOutline16 /> : null}
        </span>
      ) : null}
      <div className={styles.title}>{displayTitle}</div>
      {selecting ? null : (
        <div className={styles.action} onClick={(event) => event.stopPropagation()}>
          <Menu options={options}>
            {({ toggle }) => (
              <IconButton
                icon={<IconEllipsisOutline16 />}
                aria-label={t('more')}
                onClick={toggle}
              />
            )}
          </Menu>
        </div>
      )}
      {menuAt ? (
        <ContextMenu x={menuAt.x} y={menuAt.y} options={options} onClose={() => setMenuAt(null)} />
      ) : null}
    </div>
  )
})
