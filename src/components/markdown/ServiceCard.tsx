import { memo } from 'react'
import type { CardData } from '../../services/markdown/parse.js'
import { cardIcon } from './cardIcons.js'

/** 服务卡片：模型给标题、图标与若干条数据，这里排成一张卡 */
export const ServiceCard = memo(function ServiceCard({ data }: { data: CardData }) {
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
