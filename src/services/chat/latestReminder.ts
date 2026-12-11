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
 * 系统提示词开头的身位说明。
 * latest_reminder 只喂给服务端，模型本身读不到，所以把同一批信息在正文里再说一遍。
 */
export const createIdentityPrompt = (
  settings: ReminderSource,
  modelLabel: string,
  now = new Date()
): string => {
  const zh = settings.locale === 'zh-CN'
  const joiner = zh ? '，' : ', '
  const period = zh ? '。' : '.'
  const head =
    settings.reminderModelEnabled && modelLabel
      ? translate('identityModel', { model: modelLabel })
      : translate('identityAssistant')
  const parts: string[] = []
  if (settings.reminderTimeEnabled) {
    const date = new Intl.DateTimeFormat(settings.locale, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(now)
    const weekday = new Intl.DateTimeFormat(settings.locale, { weekday: 'long' }).format(now)
    const day = zh ? `${date} ${weekday}` : `${weekday}, ${date}`
    const clock =
      settings.reminderTimeMode === 'exact'
        ? formatClock(settings.locale, now)
        : settings.reminderTimeMode === 'rough'
          ? new Intl.DateTimeFormat(settings.locale, { hour: 'numeric' }).format(now)
          : ''
    parts.push(translate('identityNow', { time: clock ? `${day} ${clock}` : day }))
  }
  const userName = settings.reminderUserEnabled ? settings.userName.trim() : ''
  if (userName) {
    const birthday =
      settings.reminderBirthdayEnabled && settings.userBirthday
        ? translate('identityBirthday', { birthday: settings.userBirthday })
        : ''
    parts.push(translate('identityUser', { name: userName, birthday }))
  }
  if (settings.reminderLocationEnabled) {
    const place = locationName(settings.location, settings.locale)
    if (place) {
      // 前面已经报了「用户是…」，这里接着用「位于…」，不重复主语
      parts.push(translate(userName ? 'identityAt' : 'identityLocation', { location: place }))
    }
  }
  const lines = [`${head}${period}`]
  if (parts.length > 0) {
    const sentence = parts.join(joiner)
    // 英文按句首大写，不依赖各片段自己的大小写
    const text = zh ? sentence : `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`
    lines.push(`${text}${period}`)
  }
  return lines.join('\n')
}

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
