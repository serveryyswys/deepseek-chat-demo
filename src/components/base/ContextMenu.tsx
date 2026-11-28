import clsx from 'clsx'
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useDismiss, VIEWPORT_PADDING } from './anchored.js'
import type { MenuOption } from './Menu.js'
import styles from './Menu.module.css'

/**
 * 右键菜单：在指针位置展开，靠近视口右、下边缘时向内收口。
 * 与「更多」菜单共用同一套选项与样式，只是定位来源不同。
 */
export const ContextMenu = ({
  x,
  y,
  options,
  onClose,
}: {
  x: number
  y: number
  options: MenuOption[]
  onClose: () => void
}) => {
  const ref = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)

  // 先按指针位置摆放，量到自身尺寸后再收口，避免开头闪一下错误位置
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) {
      return
    }
    const { width, height } = node.getBoundingClientRect()
    const left = Math.max(
      VIEWPORT_PADDING,
      Math.min(x, window.innerWidth - width - VIEWPORT_PADDING)
    )
    const top =
      y + height + VIEWPORT_PADDING > window.innerHeight
        ? Math.max(VIEWPORT_PADDING, y - height)
        : y
    setPosition({ top, left })
  }, [x, y, options.length])

  useDismiss(true, [ref], onClose)

  return createPortal(
    <div
      ref={ref}
      role="menu"
      className={styles.menu}
      style={position ?? { top: 0, left: 0, visibility: 'hidden' }}
      onClick={(event) => event.stopPropagation()}
    >
      {options.map((option) => (
        <div
          key={option.key}
          role="menuitem"
          className={clsx(styles.option, option.danger && styles.danger)}
          onClick={(event) => {
            // 菜单挂在 body 上，但事件仍沿 React 树冒泡到会话行，先挡住避免顺带切换会话
            event.stopPropagation()
            onClose()
            option.onSelect()
          }}
        >
          <span className={styles.icon}>{option.icon}</span>
          {option.label}
        </div>
      ))}
    </div>,
    document.body
  )
}
