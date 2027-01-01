import type { InstrumentInfo } from './model'

type Props = { info: InstrumentInfo } & (
  | { layout: 'tab' }
  | { layout: 'inline' }
  | { layout: 'holding'; status?: string }
  | { layout: 'watch'; groups: string }
)

export function InstrumentLabel(props: Props) {
  const { info } = props
  if (props.layout === 'tab')
    return (
      <span className="tab-title" title={info.listing}>
        {info.name}
      </span>
    )
  if (props.layout === 'inline')
    return (
      <>
        <b>{info.name}</b>
        <small>{info.name === info.symbol ? info.market : info.listing}</small>
      </>
    )
  const watch = props.layout === 'watch'
  return (
    <>
      <b className="instrument-label" title={info.officialName}>
        <span className={watch ? 'watch-name' : undefined}>
          {info.name}
          <small>
            {watch ? props.groups : info.listing}
            {!watch && props.status && ' · ' + props.status}
          </small>
        </span>
      </b>
      {watch && (
        <>
          <span>{info.market}</span>
          <span>{info.symbol}</span>
        </>
      )}
    </>
  )
}
