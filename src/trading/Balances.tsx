import type { ReactNode } from 'react'
import { Icon } from '../shell/Controls'
import { formatAccountNumber } from './model'
import { terms } from './terms'

export const columns = [
  ['name', '보유 종목'],
  ['quantity', terms.holdings],
  ['average', terms.averagePrice],
  ['price', '현재가'],
  ['investment', terms.investment],
  ['value', terms.valuation],
  ['gain', terms.unrealized],
  ['change', terms.returnRate],
]

interface AccountPanelProps {
  name?: string
  accountNumber?: string
  details?: ReactNode
  funds: ReactNode
  children: ReactNode
}

export function AccountPanel({ name, accountNumber, funds, details, children }: AccountPanelProps) {
  return (
    <section className="sheet positions live-positions" aria-label={name} aria-hidden={name === undefined}>
      <div className="row panel-head">
        <h2>
          <Icon name="wallet" size={19} />
          {name ?? <span className="balance-placeholder" />}
          {accountNumber && <span className="account-number">{formatAccountNumber(accountNumber)}</span>}
        </h2>
        {funds}
      </div>
      {details}
      {children && <div className="account-body">{children}</div>}
    </section>
  )
}
