/**
 * 服务卡片能用的 Lucide 图标名。
 * 这一份同时给提示词和渲染表用，避免两边对不上。
 */
export const CARD_ICON_NAMES = [
  'sun',
  'moon',
  'cloud',
  'cloud-sun',
  'cloud-rain',
  'cloud-snow',
  'cloud-lightning',
  'wind',
  'droplets',
  'thermometer',
  'snowflake',
  'sunrise',
  'sunset',
  'gauge',
  'clock',
  'calendar',
  'timer',
  'map-pin',
  'navigation',
  'activity',
  'trending-up',
  'zap',
  'star',
  'alert-triangle',
] as const

export type CardIconName = (typeof CARD_ICON_NAMES)[number]

/** 写进提示词的清单 */
export const CARD_ICON_HINT = CARD_ICON_NAMES.join(', ')
