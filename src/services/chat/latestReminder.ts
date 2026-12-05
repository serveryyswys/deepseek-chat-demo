import { getRegionName, provinces, type UserLocation } from '../location.js'
import type { Locale, TimeMode } from '../settings.js'
import type { ChatModel } from '../api/types.js'
import { formatDate } from '../../utils/format.js'
import { translate } from '../../i18n/index.js'
import { modelName } from '../models.js'

const locationName = (location: UserLocation | null, locale: Locale): string => {
  if (!location) {
    return ''
  }
  if (location.region === 'CN' && locale === 'zh-CN') {
    const province = provinces.find((item) => item.code === location.province)
    const city = province?.cities.find((item) => item.code === location.city)
    return city?.name ?? province?.name ?? getRegionName('CN', locale)
  }
  return getRegionName(location.region, locale)
}

/** 提醒里可以开关的内容：时间、地区、模型名称、用户名称、生日 */
export type ReminderSource = {
  locale: Locale
  location: UserLocation | null
  reminderTimeEnabled: boolean
  reminderTimeMode: TimeMode
  reminderLocationEnabled: boolean
  reminderModelEnabled: boolean
  reminderUserEnabled: boolean
  userName: string
  reminderBirthdayEnabled: boolean
  userBirthday: string
}

/** 精确时间：官方提醒格式放不下，改由系统提示词单独说明 */
export const formatClock = (locale: Locale, now = new Date()): string =>
  new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now)

/**
 * 提醒内容：
 * - DeepSeek 接口只认 <date>,<weekday>,<location>,<platform>,<language> 五个字段，
 *   多一个字段就会解析失败，因此这类模型只注入官方元信息；
 * - 其它模型可以用扩展段，按各开关拼装。
 */
export const createLatestReminder = (
  settings: ReminderSource,
  model?: ChatModel,
  now = new Date(),
  deepseek = true
): string => {
  const weekday = new Intl.DateTimeFormat(settings.locale, { weekday: 'long' }).format(now)
  if (deepseek) {
    // 日期是必填项：关掉时间就不再发送这一行，避免出现空日期
    if (!settings.reminderTimeEnabled) {
      return ''
    }
    return [
      formatDate(now) ?? '',
      weekday,
      settings.reminderLocationEnabled ? locationName(settings.location, settings.locale) : '',
      'Web',
      translate('latestReminderLanguage'),
    ].join(',')
  }
  const parts: string[] = []
  if (settings.reminderTimeEnabled) {
    parts.push(formatDate(now) ?? '', weekday)
    // 时间取用户本机时钟：大致时间只到小时，精确时间到分
    if (settings.reminderTimeMode === 'rough' || settings.reminderTimeMode === 'exact') {
      parts.push(
        new Intl.DateTimeFormat(
          settings.locale,
          settings.reminderTimeMode === 'exact'
            ? { hour: '2-digit', minute: '2-digit', hour12: false }
            : { hour: 'numeric' }
        ).format(now)
      )
    }
  }
  if (settings.reminderLocationEnabled) {
    parts.push(locationName(settings.location, settings.locale))
  }
  if (settings.reminderModelEnabled && model) {
    const name = modelName(model)
    if (name) {
      parts.push(`${translate('reminderModel')}:${name}`)
    }
  }
  if (settings.reminderUserEnabled) {
    const name = settings.userName.trim()
    if (name) {
      parts.push(`${translate('reminderUser')}:${name}`)
    }
  }
  if (settings.reminderBirthdayEnabled && settings.userBirthday) {
    parts.push(`${translate('reminderBirthday')}:${settings.userBirthday}`)
  }
  parts.push('Web', translate('latestReminderLanguage'))
  return parts.filter(Boolean).join(',')
}
