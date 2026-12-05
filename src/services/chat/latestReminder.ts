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

/**
 * 模型约定的信息行：日期与星期使用浏览器本地时区，避免 UTC 日期跨日。
 * 各段按设置开关拼装，关掉的项整段不出现；模型名称无法识别时同样跳过。
 */
export const createLatestReminder = (
  settings: ReminderSource,
  model?: ChatModel,
  now = new Date()
): string => {
  const parts: string[] = []
  if (settings.reminderTimeEnabled) {
    parts.push(
      formatDate(now) ?? '',
      new Intl.DateTimeFormat(settings.locale, { weekday: 'long' }).format(now)
    )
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
