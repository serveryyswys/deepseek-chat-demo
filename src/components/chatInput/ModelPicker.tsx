import clsx from 'clsx'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import {
  IconCheckOutline16,
  IconChevronDownOutline14,
  IconChevronRightOutline14,
} from '../base/icons.js'
import { setEffort, setModel, useSettings } from '../../services/settings.js'
import { EFFORT_ORDER, effortName, modelName, useAvailableModels } from '../../services/models.js'
import { useTranslate } from '../../i18n/index.js'
import { EffortSlider, effortColor } from './EffortSlider.js'
import styles from './ModelPicker.module.css'

type View = 'root' | 'model' | 'effort'

/**
 * 输入框右下角的模型席：收起时显示「模型名 + 推理等级」，点开是模型 / 推理等级两层面板。
 * 浮层挂在 body 上向上展开，避免被输入框的圆角裁切。
 * 只在扩展功能开启时渲染；关闭后输入框保持原样。
 */
export const ModelPicker = () => {
  const t = useTranslate()
  const model = useSettings((state) => state.model)
  const effort = useSettings((state) => state.effort)
  const thinking = useSettings((state) => state.thinking)
  // 深度思考关闭时推理等级不生效：预览与滑条固定显示 Off，开启后恢复上次选择的档位
  const shownEffort = thinking ? effort : 'off'
  const models = useAvailableModels()
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<View>('root')
  const { anchorRef, floatingRef, position } = useAnchoredPosition<HTMLSpanElement, HTMLDivElement>(
    open,
    { side: 'top', align: 'end', offset: 8, measureKey: view }
  )

  const close = () => {
    setOpen(false)
    setView('root')
  }

  // 点浮层与触发按钮之外、或按 Esc 关闭
  useDismiss(open, [anchorRef, floatingRef], close)

  return (
    <>
      <span ref={anchorRef} className={styles.anchor}>
        <button
          type="button"
          className={styles.trigger}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => {
            setOpen((value) => !value)
            setView('root')
          }}
        >
          <span className={styles.triggerModel}>{modelName(model)}</span>
          <span className={styles.triggerEffort} style={{ color: effortColor(shownEffort) }}>
            {effortName(shownEffort)}
          </span>
          <span className={styles.chevron}>
            <IconChevronDownOutline14 />
          </span>
        </button>
      </span>
      {open
        ? createPortal(
            <div
              ref={floatingRef}
              className={styles.panel}
              style={position ?? undefined}
              role="dialog"
              aria-label={t('modelPickerTitle')}
            >
              {view === 'root' ? (
                <>
                  <button
                    type="button"
                    className={styles.row}
                    onClick={() => setView('model')}
                    aria-haspopup="menu"
                  >
                    <span className={styles.rowLabel}>{t('modelPickerModel')}</span>
                    <span className={styles.rowValue}>
                      {modelName(model)}
                      <IconChevronRightOutline14 />
                    </span>
                  </button>
                  <button
                    type="button"
                    className={styles.row}
                    onClick={() => setView('effort')}
                    aria-haspopup="menu"
                  >
                    <span className={styles.rowLabel}>{t('modelPickerEffort')}</span>
                    <span className={styles.rowValue} style={{ color: effortColor(shownEffort) }}>
                      {effortName(shownEffort)}
                      <IconChevronRightOutline14 />
                    </span>
                  </button>
                  <EffortSlider
                    value={shownEffort}
                    label={t('modelPickerEffort')}
                    onChange={setEffort}
                    className={styles.slider}
                  />
                </>
              ) : view === 'model' ? (
                <div className={styles.list} role="menu">
                  <div className={styles.group}>{t('modelPickerGroup')}</div>
                  {models.map((item) => (
                    <button
                      key={item}
                      type="button"
                      role="menuitemradio"
                      aria-checked={item === model}
                      className={clsx(styles.item, item === model && styles.itemActive)}
                      onClick={() => {
                        setModel(item)
                        close()
                      }}
                    >
                      {modelName(item)}
                      {item === model ? <IconCheckOutline16 /> : null}
                    </button>
                  ))}
                </div>
              ) : (
                <div className={styles.list} role="menu">
                  {EFFORT_ORDER.map((item) => (
                    <button
                      key={item}
                      type="button"
                      role="menuitemradio"
                      aria-checked={item === shownEffort}
                      className={clsx(styles.item, item === shownEffort && styles.itemActive)}
                      onClick={() => {
                        setEffort(item)
                        close()
                      }}
                    >
                      {effortName(item)}
                      {item === shownEffort ? <IconCheckOutline16 /> : null}
                    </button>
                  ))}
                </div>
              )}
            </div>,
            document.body
          )
        : null}
    </>
  )
}
