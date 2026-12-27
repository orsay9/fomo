import { useLayoutEffect, useRef } from 'react'
import { useReorder } from './useReorder'
import { dot, Icon } from '../shell/Controls'
import { InstrumentLabel } from './InstrumentLabel'
import type { Directory } from './model'
import type { StockTab } from './useTradingTabs'
import { terms } from './terms'

interface Props {
  tabs: StockTab[]
  page: string
  catalog: Directory
  select: (id: string) => void
  close: (tab: StockTab) => void
  move: (id: string, to: number) => void
}

export function StockTabs({ tabs, page, catalog, select, close, move }: Props) {
  const strip = useRef<HTMLDivElement>(null)
  const { start, dragged } = useReorder(
    'x',
    tabs.map((t) => t.id),
  )
  useLayoutEffect(() => {
    strip.current?.querySelector('.chosen')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [page, tabs.length])

  return (
    <div className="open-tabs" ref={strip}>
      {tabs.map((tab, i) => {
        const s = catalog[tab.id]
        const active = page === tab.id
        return (
          <div key={tab.id} data-reorder className={'stock-tab' + (active ? ' chosen' : '')}>
            <button
              aria-pressed={active}
              aria-description={s.info.listing}
              data-id={tab.id}
              onPointerDown={(event) => start(event, i, (to) => move(tab.id, to))}
              onClick={(event) => {
                if (!event.detail || !dragged.current) select(tab.id)
              }}
            >
              <InstrumentLabel info={s.info} layout="tab" />
              {tab.dirty && dot}
            </button>
            <button
              className="icon close"
              title={terms.stockTab + ' 닫기' + (active ? ' (⌘W)' : '')}
              aria-label={s.info.name + ' 탭 닫기'}
              onClick={() => close(tab)}
            >
              <Icon name="close" size={15} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
