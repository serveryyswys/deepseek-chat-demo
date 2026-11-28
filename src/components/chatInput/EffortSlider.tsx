import clsx from 'clsx'
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { EffortLevel } from '../../services/api/types.js'
import { EFFORT_ORDER, effortName } from '../../services/models.js'
import styles from './EffortSlider.module.css'

/* ── 几何与配色：与 dsh-codex-effort-slider 的产物保持一致 ─────────────────
 * 轨道高 = 旋钮直径 28px，圆心在两端各内缩 14px，所以 pct=0/1 时圆仍是完整的圆。
 * 填充与数值文字的颜色由位置连续驱动：0~1/3 恒蓝，1/3~2/3 蓝→紫，2/3~1 紫→深紫。 */
const TRACK_HEIGHT = 28
const KNOB_RADIUS = TRACK_HEIGHT / 2
const ENERGY_START = 1 / 3
const ENERGY_END = 2 / 3
const COLOR_BLUE: readonly [number, number, number] = [77, 147, 248]
const COLOR_VIOLET: readonly [number, number, number] = [147, 51, 234]
const COLOR_DEEP: readonly [number, number, number] = [76, 29, 149]
const COLOR_TEXT_VIOLET: readonly [number, number, number] = [139, 92, 246]

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

const mixColor = (
  from: readonly [number, number, number],
  to: readonly [number, number, number],
  t: number
): string => {
  const k = clamp01(t)
  return `rgb(${Math.round(from[0] + (to[0] - from[0]) * k)},${Math.round(
    from[1] + (to[1] - from[1]) * k
  )},${Math.round(from[2] + (to[2] - from[2]) * k)})`
}

const rgbOf = (color: readonly [number, number, number]) =>
  `rgb(${color[0]},${color[1]},${color[2]})`

/** 位置 → 当前点的颜色（渐变右端） */
const fillColorFor = (pct: number): string => {
  const t = clamp01(pct)
  if (t <= ENERGY_START) {
    return rgbOf(COLOR_BLUE)
  }
  if (t <= ENERGY_END) {
    return mixColor(COLOR_BLUE, COLOR_VIOLET, (t - ENERGY_START) / (ENERGY_END - ENERGY_START))
  }
  return mixColor(COLOR_VIOLET, COLOR_DEEP, (t - ENERGY_END) / (1 - ENERGY_END))
}

/** 能量强度 0..1：第二档以前为 0，之后线性渐入到最高档的 1 */
const energyFor = (pct: number) => clamp01((clamp01(pct) - ENERGY_START) / (1 - ENERGY_START))

/** 档位文字颜色：Off 保持原色（返回空串），其余由能量驱动蓝→紫罗兰 */
export const effortColor = (effort: EffortLevel): string | undefined => {
  if (effort === 'off') {
    return undefined
  }
  const pct = EFFORT_ORDER.indexOf(effort) / (EFFORT_ORDER.length - 1)
  return mixColor(COLOR_BLUE, COLOR_TEXT_VIOLET, energyFor(pct))
}

/** 确定性伪随机：重渲染不跳变 */
const starHash01 = (index: number, salt: number) => {
  const value = (((index + 1) * salt * 2654435761) % 4294967296) >>> 0
  return ((value >>> 8) % 1000) / 1000
}

const GOLDEN_RATIO = 0.6180339887498949
const PARTICLE_COUNT = 22

/** 星尘：高度用「相位排名 → 随机槽位」铺开，避免排成斜线；相位用黄金比低差异序列 */
const PARTICLES = (() => {
  const out = Array.from({ length: PARTICLE_COUNT }, (_, index) => ({
    y: 0,
    phase: ((index + 1) * GOLDEN_RATIO) % 1,
    brightness: 0.5 + 0.5 * starHash01(index, 61),
  }))
  const byPhase = out.map((_, index) => index).sort((a, b) => out[a].phase - out[b].phase)
  const slots: number[] = []
  for (let i = 0; i < PARTICLE_COUNT; i += 1) {
    slots.push((i * 5) % PARTICLE_COUNT)
  }
  byPhase.forEach((index, rank) => {
    out[index].y = 8 + (slots[rank] / (PARTICLE_COUNT - 1)) * 84
  })
  return out
})()

const knobOffset = (pct: number) =>
  `calc(${KNOB_RADIUS}px + ${Math.round(clamp01(pct) * 10000) / 10000} * (100% - ${
    KNOB_RADIUS * 2
  }px))`

const levelAt = (pct: number): EffortLevel => {
  const step = 1 / (EFFORT_ORDER.length - 1)
  return EFFORT_ORDER[Math.round(clamp01(pct) / step)]
}

/**
 * 推理等级滑条：可拖动、可点击跳档，高档位亮起紫色星云与星尘。
 * 滑块跟手移动，档位在越过最近档位时即时切换；松手吸附到该档位。
 */
export const EffortSlider = ({
  value,
  label,
  onChange,
  className,
}: {
  value: EffortLevel
  /** 无障碍名称，由调用方按当前语言传入 */
  label: string
  onChange: (effort: EffortLevel) => void
  className?: string
}) => {
  const trackRef = useRef<HTMLDivElement>(null)
  const [dragPct, setDragPct] = useState<number | null>(null)
  const levelIndex = Math.max(0, EFFORT_ORDER.indexOf(value))
  const pct = dragPct ?? levelIndex / (EFFORT_ORDER.length - 1)
  const energy = energyFor(pct)
  const stars = Math.round(energy * PARTICLE_COUNT)

  const commit = (next: number) => {
    const level = levelAt(next)
    if (level !== value) {
      onChange(level)
    }
  }

  const pctAt = (clientX: number): number | null => {
    const track = trackRef.current
    if (!track) {
      return null
    }
    const rect = track.getBoundingClientRect()
    const usable = rect.width - KNOB_RADIUS * 2
    if (!(usable > 0)) {
      return null
    }
    return clamp01((clientX - rect.left - KNOB_RADIUS) / usable)
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return
    }
    const next = pctAt(event.clientX)
    if (next === null) {
      return
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragPct(next)
    commit(next)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragPct === null || !event.currentTarget.hasPointerCapture(event.pointerId)) {
      return
    }
    const next = pctAt(event.clientX)
    if (next === null) {
      return
    }
    setDragPct(next)
    commit(next)
  }

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    setDragPct(null)
  }

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={EFFORT_ORDER.length - 1}
      aria-valuenow={levelIndex}
      aria-valuetext={effortName(value)}
      className={clsx(styles.track, className)}
      data-energy={energy > 0 ? '1' : '0'}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={(event) => {
        const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
        if (direction === 0) {
          return
        }
        event.preventDefault()
        const next = Math.min(EFFORT_ORDER.length - 1, Math.max(0, levelIndex + direction))
        if (next !== levelIndex) {
          onChange(EFFORT_ORDER[next])
        }
      }}
    >
      <div
        className={styles.fill}
        style={{
          width: knobOffset(pct),
          background: `linear-gradient(90deg, ${rgbOf(COLOR_BLUE)}, ${fillColorFor(pct)})`,
        }}
      />
      <div
        className={styles.energy}
        style={{ width: knobOffset(pct), opacity: energy }}
        aria-hidden
      >
        <div className={styles.sweep} />
      </div>
      <div
        className={styles.stars}
        style={{ width: knobOffset(pct), opacity: 0.6 + 0.4 * energy }}
        aria-hidden
      >
        {PARTICLES.slice(0, stars).map((particle, index) => (
          <span
            key={index}
            className={styles.star}
            style={{
              top: `${particle.y}%`,
              animationDuration: `${1.5 * (1 - 0.08 + 0.16 * starHash01(index, 29))}s`,
              animationDelay: `${-(((particle.phase + starHash01(index, 53) * 0.03) % 1) * 2)}s`,
              ['--star-brightness' as string]: particle.brightness,
            }}
          >
            <span className={styles.starDot} />
          </span>
        ))}
      </div>
      {EFFORT_ORDER.map((level, index) => (
        <span
          key={level}
          className={styles.tick}
          data-on={index <= levelIndex ? '1' : '0'}
          style={{ left: knobOffset(index / (EFFORT_ORDER.length - 1)) }}
        />
      ))}
      <div className={styles.knob} style={{ left: knobOffset(pct) }} />
    </div>
  )
}
