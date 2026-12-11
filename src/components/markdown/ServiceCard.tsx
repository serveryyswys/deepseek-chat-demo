import { memo } from 'react'
import type { CardData } from '../../services/markdown/parse.js'
import { cardIcon } from './cardIcons.js'

/** 表盘：按 card 里的 HH:MM 摆时针与分针，纯装饰 */
const ClockDial = memo(function ClockDial({ time }: { time: string }) {
  const match = /^(\d{1,2}):(\d{2})/.exec(time.trim())
  const minute = match ? Math.min(Number(match[2]), 59) : 0
  const hour = match ? Number(match[1]) % 12 : 0
  const hourAngle = hour * 30 + minute * 0.5
  const minuteAngle = minute * 6
  return (
    <svg className="ds-card-dial" viewBox="0 0 100 100" aria-hidden>
      <circle cx="50" cy="50" r="47" fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="1" />
      {Array.from({ length: 12 }, (_, index) => {
        const number = index + 1
        const rad = ((number * 30 - 90) * Math.PI) / 180
        return (
          <text
            key={number}
            x={50 + 34 * Math.cos(rad)}
            y={50 + 34 * Math.sin(rad) + 3.2}
            textAnchor="middle"
            className="ds-card-dial-number"
          >
            {number}
          </text>
        )
      })}
      <line
        x1="50"
        y1="50"
        x2="50"
        y2="27"
        className="ds-card-dial-hour"
        transform={`rotate(${hourAngle} 50 50)`}
      />
      <line
        x1="50"
        y1="50"
        x2="50"
        y2="17"
        className="ds-card-dial-minute"
        transform={`rotate(${minuteAngle} 50 50)`}
      />
      <circle cx="50" cy="50" r="2.6" className="ds-card-dial-pin" />
    </svg>
  )
})

const TimeCard = memo(function TimeCard({ data }: { data: CardData }) {
  return (
    <div className="ds-card ds-card-time">
      <div className="ds-card-time-main">
        <span className="ds-card-clock">{data.value ?? data.title}</span>
        {data.value && data.title ? <span className="ds-card-time-label">{data.title}</span> : null}
        {data.subtitle ? <span className="ds-card-time-zone">{data.subtitle}</span> : null}
        {data.note ? <span className="ds-card-time-note">{data.note}</span> : null}
      </div>
      <ClockDial time={data.value ?? ''} />
    </div>
  )
})

const LocationCard = memo(function LocationCard({ data }: { data: CardData }) {
  const Pin = cardIcon('map-pin')
  return (
    <div className="ds-card ds-card-location">
      <div className="ds-card-location-head">
        {Pin ? (
          <Pin className="ds-card-location-icon" size={15} strokeWidth={2} aria-hidden />
        ) : null}
        {data.subtitle ? <span>{data.subtitle}</span> : null}
      </div>
      <div className="ds-card-location-title">{data.title}</div>
      {data.address ? <div className="ds-card-location-address">{data.address}</div> : null}
      {data.coords ? <div className="ds-card-location-coords">{data.coords}</div> : null}
      {data.footer ? <div className="ds-card-footer">{data.footer}</div> : null}
    </div>
  )
})

/** 余额卡：金额大字，状态只影响颜色 */
const BalanceCard = memo(function BalanceCard({ data }: { data: CardData }) {
  const low = data.status === 'low' || data.status === 'insufficient'
  return (
    <div
      className={low ? 'ds-card ds-card-balance ds-card-balance-low' : 'ds-card ds-card-balance'}
    >
      {data.title ? <span className="ds-card-balance-label">{data.title}</span> : null}
      <div className="ds-card-balance-amount">
        <span className="ds-card-balance-value">{data.amount ?? data.title}</span>
        {data.currency ? <span className="ds-card-balance-currency">{data.currency}</span> : null}
      </div>
      {data.note ? <span className="ds-card-balance-note">{data.note}</span> : null}
    </div>
  )
})

/** 服务卡片：时间与位置各有专门排版，其余按标题加数据行渲染 */
export const ServiceCard = memo(function ServiceCard({ data }: { data: CardData }) {
  if (data.type === 'time') {
    return <TimeCard data={data} />
  }
  if (data.type === 'location') {
    return <LocationCard data={data} />
  }
  if (data.type === 'balance') {
    return <BalanceCard data={data} />
  }
  const Icon = cardIcon(data.icon)
  return (
    <div className="ds-card">
      <div className="ds-card-head">
        {Icon ? <Icon className="ds-card-icon" size={20} strokeWidth={1.8} aria-hidden /> : null}
        <div className="ds-card-titles">
          <span className="ds-card-title">{data.title}</span>
          {data.subtitle ? <span className="ds-card-subtitle">{data.subtitle}</span> : null}
        </div>
      </div>
      {data.items && data.items.length > 0 ? (
        <dl className="ds-card-items">
          {data.items.map((item, index) => (
            <div className="ds-card-item" key={`${item.label}-${index}`}>
              <dt>{item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {data.footer ? <div className="ds-card-footer">{data.footer}</div> : null}
    </div>
  )
})
