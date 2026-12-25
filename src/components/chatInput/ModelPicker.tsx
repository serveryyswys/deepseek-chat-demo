import clsx from 'clsx'
import { Fragment, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import {
  IconCheckOutline16,
  IconChevronDownOutline14,
  IconChevronRightOutline14,
} from '../base/icons.js'
import { setEffort, setModel, useSettings } from '../../services/settings.js'
import { EFFORT_ORDER, effortName, modelName, MODEL_ORDER } from '../../services/models.js'
import { setActiveModel, useSpectrum } from '../../services/spectrum/store.js'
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
  // 模型谱开启后，列表与当前模型都来自模型谱
  const spectrumEnabled = useSettings((state) => state.spectrumEnabled)
  const spectrumModels = useSpectrum((state) => state.models)
  const spectrumProviders = useSpectrum((state) => state.providers)
  const activeId = useSpectrum((state) => state.activeModelId)
  // 深度思考关闭时推理等级不生效：预览与滑条固定显示 Off，开启后恢复上次选择的档位
  const shownEffort = thinking ? effort : 'off'
  // 按提供商名分组：模型谱里用提供商自己的名字，内置模型归到 DeepSeek
  // 同一提供商的模型排在一起，分组标题才不会重复出现
  const providerOrder = new Map(spectrumProviders.map((provider, index) => [provider.id, index]))
  const options = spectrumEnabled
    ? spectrumModels
        .filter((item) => item.enabled)
        .map((item) => ({
          id: item.id,
          label: item.name,
          order: providerOrder.get(item.providerId) ?? spectrumProviders.length,
          group:
            spectrumProviders.find((provider) => provider.id === item.providerId)?.name ??
            t('modelPickerGroup'),
        }))
        .sort((a, b) => a.order - b.order)
    : MODEL_ORDER.map((item) => ({
        id: item as string,
        label: modelName(item),
        order: 0,
        group: t('modelPickerGroup'),
      }))
  const [query, setQuery] = useState('')
  const keyword = query.trim().toLowerCase()
  const shownOptions = keyword
    ? options.filter((item) =>
        [item.label, item.id, item.group].some((value) => value.toLowerCase().includes(keyword))
      )
    : options
  const selectedId = spectrumEnabled ? (activeId ?? '') : model
  const selectedLabel =
    options.find((item) => item.id === selectedId)?.label ??
    (spectrumEnabled ? '' : modelName(model))
  // 最高思考等级决定滑条能用到的档位，0 表示不带思考
  const maxThinking = spectrumEnabled
    ? (spectrumModels.find((item) => item.id === selectedId)?.maxThinking ?? 3)
    : 3
  const efforts = EFFORT_ORDER.slice(0, maxThinking + 1)
  const select = (id: string) => {
    if (spectrumEnabled) {
      setActiveModel(id)
      return
    }
    setModel(id as (typeof MODEL_ORDER)[number])
  }
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<View>('root')
  const { anchorRef, floatingRef, position } = useAnchoredPosition<HTMLSpanElement, HTMLDivElement>(
    open,
    { side: 'top', align: 'end', offset: 8, measureKey: view }
  )

  const close = () => {
    setOpen(false)
    setView('root')
    setQuery('')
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
          <span className={styles.triggerModel}>{selectedLabel}</span>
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
                      {selectedLabel}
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
                  {maxThinking === 0 ? null : (
                    <EffortSlider
                      value={shownEffort}
                      label={t('modelPickerEffort')}
                      onChange={setEffort}
                      className={styles.slider}
                    />
                  )}
                </>
              ) : view === 'model' ? (
                <>
                  <input
                    className={styles.search}
                    value={query}
                    placeholder={t('modelPickerSearch')}
                    aria-label={t('modelPickerSearch')}
                    autoFocus
                    onChange={(event) => setQuery(event.target.value)}
                  />
                  <div className={clsx(styles.list, styles.listScroll)} role="menu">
                    {shownOptions.length === 0 ? (
                      <div className={styles.empty}>{t('modelPickerEmpty')}</div>
                    ) : (
                      shownOptions.map((item, index) => (
                        <Fragment key={item.id}>
                          {index === 0 || shownOptions[index - 1].group !== item.group ? (
                            <div className={styles.group}>{item.group}</div>
                          ) : null}
                          <button
                            type="button"
                            role="menuitemradio"
                            aria-checked={item.id === selectedId}
                            className={clsx(
                              styles.item,
                              item.id === selectedId && styles.itemActive
                            )}
                            onClick={() => {
                              select(item.id)
                              close()
                            }}
                          >
                            {item.label}
                            {item.id === selectedId ? <IconCheckOutline16 /> : null}
                          </button>
                        </Fragment>
                      ))
                    )}
                  </div>
                </>
              ) : (
                <div className={styles.list} role="menu">
                  {efforts.map((item) => (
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
