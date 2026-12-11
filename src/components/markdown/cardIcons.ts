import {
  Activity,
  AlertTriangle,
  Calendar,
  Clock,
  Cloud,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  Gauge,
  MapPin,
  Moon,
  Navigation,
  Snowflake,
  Star,
  Sun,
  Sunrise,
  Sunset,
  Thermometer,
  Timer,
  TrendingUp,
  Wind,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import type { CardIconName } from '../../services/markdown/cardSpec.js'

/**
 * 卡片图标表：模型只写名字（kebab-case），这边查表渲染。
 * 只收天气、时间与常用指标，避免把整套图标打进包里。
 */
export const CARD_ICONS: Record<CardIconName, LucideIcon> = {
  'alert-triangle': AlertTriangle,
  activity: Activity,
  calendar: Calendar,
  clock: Clock,
  cloud: Cloud,
  'cloud-lightning': CloudLightning,
  'cloud-rain': CloudRain,
  'cloud-snow': CloudSnow,
  'cloud-sun': CloudSun,
  droplets: Droplets,
  gauge: Gauge,
  'map-pin': MapPin,
  moon: Moon,
  navigation: Navigation,
  snowflake: Snowflake,
  star: Star,
  sun: Sun,
  sunrise: Sunrise,
  sunset: Sunset,
  thermometer: Thermometer,
  timer: Timer,
  'trending-up': TrendingUp,
  wind: Wind,
  zap: Zap,
}

export const cardIcon = (name: string | undefined): LucideIcon | undefined =>
  name ? CARD_ICONS[name as CardIconName] : undefined
