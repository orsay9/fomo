import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { Icon } from '../shell/Controls'
import { CurrencySwitch, type Unit } from './Exchange'
import { InstrumentLabel } from './InstrumentLabel'
import { PortfolioSummary } from './PortfolioSummary'
import { countries, portion, regions, type Scope } from './allocation'
import { sector } from './donut'
import type { evaluate } from './live'
import { compare, tint, type InstrumentInfo } from './model'
import { fixedPages, terms } from './terms'

type Portfolio = ReturnType<typeof evaluate>
type Stock = Portfolio['holdings'][number]
type Column = keyof Stock['keys']
const columns: [Column, string][] = [
  ['name', '종목명'],
  ['weight', '비중'],
  ['quantity', terms.holdings],
  ['price', '현재가'],
  ['value', terms.valuation],
  ['change', terms.returnRate],
]
const scopes: Scope[] = ['all', ...countries]
const colors = {
  kr: ['var(--kr)', '#29b2b1', '#9783e9', '#e7a545', '#6aa7dc'],
  us: ['var(--us)', '#4579ec', '#25b5a3', '#e7a545', '#e1748e'],
}
const tone = (color: string) => ({ '--tone': color }) as CSSProperties

interface HomeState {
  scope: Scope
  sort: { key: Column; dir: number }
  pinned?: string
}
export const homeDefaults: HomeState = { scope: 'all', sort: { key: 'weight', dir: -1 } }
export interface HomeControls {
  state: HomeState
  change: (state: HomeState) => void
}

function allocation(summary: Portfolio, scope: Scope) {
  const totals = summary.funds.breakdown
  const total = totals[scope]
  const rows = summary.holdings
    .filter((r) => scope === 'all' || r.region === scope)
    .sort((a, b) => (a.won === b.won ? 0 : a.won > b.won ? -1 : 1))
    .map((r, i) => ({
      ...r,
      id: r.info.key,
      name: r.info.name,
      color:
        scope === 'all' ? colors[r.region][0] : (colors[scope][i] ?? `hsl(${(i * 137.5) % 360} 64% 56%)`),
      weight: r.priced ? portion(r.won, total.won) : '—',
    }))
  const legend = countries.map((id) => ({
    ...totals[id],
    id,
    name: regions[id],
    color: colors[id][0],
    weight: portion(totals[id].won, totals.all.won),
  }))
  const items = scope === 'all' ? legend : rows
  let angle = 0
  const slices = items
    .filter((r) => r.won > 0n)
    .map((r) => {
      const from = angle
      // 부동소수점 변환은 SVG 좌표를 구할 때만 한다.
      angle += Math.PI * 2 * (Number(r.won) / Number(total.won))
      return { ...r, path: sector(from, angle) }
    })
  return { scope, total, legend, rows, slices, share: portion(total.won, totals.all.won) }
}
type Mix = ReturnType<typeof allocation>
type Target = { key: string; row?: string }
interface Linked {
  mix: Mix
  selected?: Target
  pinned?: string
  preview: (target?: Target) => void
  select: (key: string, row?: string) => void
}
function link(target: Target, { preview, select }: Linked) {
  const activate = () => select(target.key, target.row)
  return {
    onPointerEnter: () => preview(target),
    onPointerLeave: () => preview(),
    onFocus: () => preview(target),
    onBlur: () => preview(),
    onClick: activate,
    onKeyDown: (event: KeyboardEvent) => {
      if (
        event.target !== event.currentTarget ||
        event.currentTarget instanceof HTMLButtonElement ||
        (event.key !== 'Enter' && event.key !== ' ')
      )
        return
      event.preventDefault()
      const chart = event.currentTarget.closest('.home-grid')
      activate()
      if (target.key === 'kr' || target.key === 'us')
        requestAnimationFrame(() => chart?.querySelector<HTMLButtonElement>('.mix-reset')?.focus())
    },
  }
}

function AllocationChart(props: Linked) {
  const {
    mix: { scope, total, legend, rows, slices, share },
    selected,
    pinned,
    select,
  } = props
  const whole = scope === 'all'
  const active = slices.find((r) => r.id === selected?.key)
  const value = active ?? total
  const name = active?.name ?? (whole ? '전체 주식' : regions[scope] + ' 주식')
  const empty = rows.length ? '평가 가능한 잔고가 없어요' : '보유 종목이 없어요'
  return (
    <section className="mix card" data-widget="allocation" aria-label="보유 자산 비중">
      <div className="row">
        <h3>{whole ? '국가별 비중' : '종목별 비중'}</h3>
        {!whole && (
          <button className="mix-reset" onClick={() => select('all')}>
            <Icon name="back" size={16} />
            전체 보기
          </button>
        )}
      </div>
      <div className="ring-box">
        <svg
          key={scope}
          className="donut"
          viewBox="-128 -128 256 256"
          role="group"
          aria-label="보유 자산 비중"
        >
          {!slices.length && <circle r="104" strokeWidth="36" stroke="var(--sub)" fill="none" />}
          {slices.map((r) => (
            <path
              key={r.id}
              role="button"
              tabIndex={0}
              data-slice={r.id}
              aria-label={r.name + ' ' + r.weight}
              aria-pressed={pinned === r.id}
              className={!active ? '' : active.id === r.id ? 'lit' : 'dim'}
              fill={r.color}
              stroke={r.color}
              d={r.path}
              {...link({ key: r.id }, props)}
            />
          ))}
        </svg>
        <button
          className="mix-center"
          aria-disabled={whole}
          aria-label={[name, slices.length ? value.valuation : empty, !whole && '전체 보기']
            .filter(Boolean)
            .join(', ')}
          data-exact={value.compact !== value.valuation ? value.valuation : undefined}
          onClick={() => !whole && select('all')}
        >
          <small className="name">{name}</small>
          {slices.length ? (
            <>
              <strong className={active ? 'share' : ''}>{active ? active.weight : value.compact}</strong>
              <span className="extra">{active ? value.compact : rows.length + '개 종목'}</span>
            </>
          ) : (
            <span className="extra">{empty}</span>
          )}
        </button>
      </div>
      <div className="mix-legend">
        {whole ? (
          legend.map((c) => (
            <button
              style={tone(c.color)}
              key={c.id}
              data-country={c.id}
              className={active?.id === c.id ? 'marked' : ''}
              {...link({ key: c.id }, props)}
            >
              <i className="marker" />
              <b>{c.name}</b>
              <strong>{c.valuation}</strong>
              <span className="portion">{c.weight}</span>
              <Icon name="right" size={14} />
            </button>
          ))
        ) : (
          <>
            <div className="scope-metric">
              <span>전체 주식 중 비중</span>
              <strong>{share}</strong>
            </div>
            <div className="scope-metric">
              <span>{terms.unrealized}</span>
              <strong className={tint(total.direction)}>
                {total.gain} {total.percent !== '—' && <span>{total.percent}</span>}
              </strong>
            </div>
          </>
        )}
      </div>
    </section>
  )
}

// 필터 적용 전 전체 잔고로 너비를 정한다. 긴 숫자에는 자릿수와 셀 여백만큼 확보한다.
function holdingWidths(stocks: Stock[]): Record<Column, string> {
  function width(key: 'quantity' | 'price' | 'valuation' | 'percent', minimum: number, padding = 25) {
    const digits = stocks.reduce((max, stock) => Math.max(max, stock[key].length), 0)
    return `max(${minimum}px, ${digits}ch + ${padding}px)`
  }
  return {
    name: stocks.some((stock) => stock.status) ? '210px' : '186px',
    weight: '86px',
    quantity: width('quantity', 103),
    price: width('price', 110),
    value: width('valuation', 132),
    change: width('percent', 104, 34),
  }
}

type OpenHolding = { openStock: (info: InstrumentInfo) => void }
function HoldingsTable(
  props: Linked & OpenHolding & Pick<HomeState, 'sort'> & { stocks: Stock[]; sortBy: (key: Column) => void },
) {
  const {
    mix: { rows, scope },
    selected,
    pinned,
    sort,
    sortBy,
  } = props
  const panel = useRef<HTMLElement>(null)
  const widths = useMemo(() => holdingWidths(props.stocks), [props.stocks])
  const sorted = useMemo(() => {
    const keys = (row: Stock) => (scope === 'us' && row.dollarKeys ? row.dollarKeys : row.keys)
    return rows.slice().sort((a, b) => {
      if (sort.key === 'change' && a.change !== null && b.change !== null)
        return compare(a.change * b.returnBase, b.change * a.returnBase, sort)
      const left = keys(a)[sort.key],
        right = keys(b)[sort.key]
      if (left === null || right === null) return Number(left === null) - Number(right === null)
      return compare(left, right, sort)
    })
  }, [rows, scope, sort])
  useLayoutEffect(() => {
    const el = panel.current!
    el.scrollTop = 0
  }, [scope, sort])
  useLayoutEffect(() => {
    if (pinned) panel.current?.querySelector('.pinned')?.scrollIntoView({ block: 'nearest' })
  }, [pinned, scope])
  return (
    <section ref={panel} className="home-holdings card" data-widget="positions" aria-label="보유 종목">
      <table>
        <colgroup>
          {columns.map(([key]) => (
            <col key={key} style={{ width: widths[key] }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map(([key, label]) => {
              const active = sort.key === key
              return (
                <th
                  key={key}
                  scope="col"
                  aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}
                >
                  <button onClick={() => sortBy(key)}>
                    {label}
                    <Icon name={active ? (sort.dir === 1 ? 'up' : 'down') : 'sort'} size={13} />
                  </button>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody key={scope}>
          {sorted.map((r) => {
            const key = scope === 'all' ? r.region : r.id
            const marked = selected?.row ? selected.row === r.id : selected?.key === key
            return (
              <tr
                key={r.id}
                data-stock={r.id}
                tabIndex={0}
                style={tone(r.color)}
                className={(marked ? 'marked' : '') + (pinned === r.id ? ' pinned' : '')}
                {...link({ key, row: r.id }, props)}
              >
                <td>
                  <div className="entry">
                    <span className="marker" />
                    <InstrumentLabel info={r.info} layout="holding" status={r.status} />
                    <button
                      className="open-holding"
                      aria-label={r.info.name + ' 종목 정보 열기'}
                      title={r.info.name + ' 종목 정보 열기'}
                      onClick={(event) => {
                        event.stopPropagation()
                        props.openStock(r.info)
                      }}
                    >
                      <Icon name="chart" size={16} />
                    </button>
                  </div>
                </td>
                <td>{r.weight}</td>
                <td>{r.quantity}</td>
                <td>{r.price}</td>
                <td>{r.valuation}</td>
                <td className={tint(r.change ?? 0n)}>{r.percent}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {!rows.length && <p className="empty">보유 종목이 없습니다</p>}
    </section>
  )
}

type Props = HomeControls & Unit & OpenHolding & { summary?: Portfolio; actions?: ReactNode }
export function Home({ summary, state, change, actions, openStock, ...unit }: Props) {
  const { scope, sort } = state
  const mix = useMemo(() => summary && allocation(summary, scope), [summary, scope])
  const [hover, preview] = useState<Target>()
  const pinned = mix?.rows.find((r) => r.id === state.pinned)?.id
  function select(key: string, row?: string) {
    preview(undefined)
    if (key === 'all' || key === 'kr' || key === 'us') change({ scope: key, sort, pinned: row })
    else change({ ...state, pinned: pinned === key ? undefined : key })
  }
  const linked = mix && {
    mix,
    selected: hover ?? (pinned ? { key: pinned } : undefined),
    pinned,
    preview,
    select,
  }
  function sortBy(key: Column) {
    change({ ...state, sort: { key, dir: sort.key === key ? -sort.dir : key === 'name' ? 1 : -1 } })
  }
  return (
    <div className="page home-page">
      <div className="page-title">
        <h1>{fixedPages.home.title}</h1>
        <div className="home-actions">{actions}</div>
        <CurrencySwitch {...unit} />
      </div>
      <div className="home-grid">
        <section className="card" data-widget="summary" aria-label="전체 투자 현황">
          <PortfolioSummary data={summary?.funds} converted={unit.converted} />
        </section>
        <div className="scope-line">
          <h2>
            {fixedPages.accounts.title} <span className="home-count">{mix?.rows.length}</span>
          </h2>
          <div className="switches" role="group" aria-label="국가 선택">
            {scopes.map((id) => (
              <button key={id} aria-pressed={scope === id} onClick={() => select(id)}>
                {id === 'all' ? '전체' : regions[id]}
              </button>
            ))}
          </div>
        </div>
        {linked && summary ? (
          <>
            <AllocationChart {...linked} />
            <HoldingsTable
              {...linked}
              openStock={openStock}
              stocks={summary.holdings}
              sort={sort}
              sortBy={sortBy}
            />
          </>
        ) : (
          <div role="status" className="home-loading card">
            잔고와 환율을 불러오고 있어요
          </div>
        )}
      </div>
    </div>
  )
}
