import { toolMark, type CursorStep } from './cursor.js'

/**
 * 光标播放器：把生成脚本按“播放预算”播出来。
 * 正文输出与光标编辑共用同一个计数，不存在两套动画各自跑的时间线；
 * 脚本变化时用同一个计数重算，画面始终是当前脚本的一帧，不会残留旧的中间状态。
 */

/** 光标移动的播放单位：一个单位走过 2 个字符，因此移动本身也要花时间 */
const MOVE_UNIT = 2
/** 一次移动最多占这么多单位，再远的跳转也只是滑得快一点，不会僵住 */
const MOVE_MAX_UNITS = 45

/** 跟随模型输出时，各类动作每帧推进的单位数 */
const ERASE_STEP = 1
const TYPE_STEP = 2
const MOVE_STEP = 1

const moveCost = (step: Extract<CursorStep, { kind: 'move' }>) => {
  const distance = Math.abs(step.at - step.from)
  return distance === 0 ? 0 : Math.min(MOVE_MAX_UNITS, Math.max(1, Math.ceil(distance / MOVE_UNIT)))
}

const stepCost = (step: CursorStep) =>
  step.kind === 'insert'
    ? step.text.length
    : step.kind === 'erase'
      ? step.count
      : step.kind === 'tool'
        ? 1
        : moveCost(step)

/** 删除、覆盖的新句、光标移动需要逐帧播放，正文与工具行直接补全 */
const paced = (step: CursorStep) =>
  step.kind === 'erase' ||
  step.kind === 'move' ||
  (step.kind === 'insert' && step.animated === true)

const paceStep = (step: CursorStep) =>
  step.kind === 'erase' ? ERASE_STEP : step.kind === 'move' ? MOVE_STEP : TYPE_STEP

/** 脚本全部播完需要消耗的单位数 */
export const totalWork = (steps: CursorStep[]) =>
  steps.reduce((sum, step) => sum + stepCost(step), 0)

export type Played = {
  text: string
  /** 插入点，等于正文长度时在末尾 */
  caret: number
  /** 脚本已全部播出 */
  done: boolean
}

/**
 * 重放脚本到第 revealed 个单位：插入写到脚本给定的位置，退格从原句末尾往回删，
 * 光标按距离滑到新位置，工具行在同一位置插入占位字符。
 * 只看计数不看时间，因此重放结果只由脚本与计数决定。
 */
export const playScript = (steps: CursorStep[], revealed: number): Played => {
  let text = ''
  let caret = 0
  let left = revealed
  let done = true
  for (const step of steps) {
    if (step.kind === 'move') {
      const cost = moveCost(step)
      if (left <= 0 && cost > 0) {
        done = false
        break
      }
      const take = Math.min(left, cost)
      // 按走过的比例插值，光标在正文里滑过去而不是瞬移
      caret = cost === 0 ? step.at : step.from + Math.round(((step.at - step.from) * take) / cost)
      left -= take
      done = done && take === cost
      continue
    }
    if (left <= 0) {
      done = false
      break
    }
    if (step.kind === 'erase') {
      // 一次删掉这一段能承受的字符，视觉上就是从原句末尾往回退格
      const take = Math.min(left, step.count)
      const end = step.at + step.count
      text = text.slice(0, end - take) + text.slice(end)
      // 光标停在剩余原句的末尾，看起来像退格键
      caret = end - take
      left -= take
      done = done && take === step.count
      continue
    }
    if (step.kind === 'tool') {
      text = text.slice(0, step.at) + toolMark(step.index) + text.slice(step.at)
      caret = step.at + 1
      left -= 1
      continue
    }
    const take = Math.min(left, step.text.length)
    text = text.slice(0, step.at) + step.text.slice(0, take) + text.slice(step.at)
    caret = step.at + take
    left -= take
    done = done && take === step.text.length
  }
  return { text, caret, done }
}

/**
 * 下一帧播到哪个单位：
 * - perTick > 0（用户指定了输出速率）：所有动作都按同一个速率推进；
 * - perTick = 0（跟随模型）：正文与工具行立即补全，删除、重写、光标移动按各自节奏推进，
 *   并且只推进到下一个需要播放的动作之前，不会一步跳过去。
 */
export const nextRevealed = (steps: CursorStep[], revealed: number, perTick: number): number => {
  if (perTick > 0) {
    return revealed + perTick
  }
  let pos = 0
  let at = revealed
  for (const step of steps) {
    const cost = stepCost(step)
    const end = pos + cost
    if (at >= end) {
      pos = end
      continue
    }
    if (!paced(step)) {
      // 正文与工具行不等动画，整步补全后继续看下一步
      at = end
      pos = end
      continue
    }
    return at + Math.min(paceStep(step), end - at)
  }
  return at
}
