import type { CSSProperties } from 'react'
import { formatRate, plural } from '../lib/currencies'
import { local } from '../lib/format'
import { UNIT, payout, priceFromRate } from '../lib/math'

const scenarios: [string, bigint][] = [
  ['Dollar rises 5%', 105n], ['Dollar doesn’t move', 100n], ['Dollar falls 5%', 95n],
  ['Dollar falls 10%', 90n], ['Dollar falls 15%', 85n],
]
const widest = 105n

type Props = { currency: string; amount: bigint; spot: bigint; floor: bigint }

/** What the paycheck is worth on payday, with and without the payout, at five exchange rates. */
export function Outcomes({currency, amount, spot, floor}: Props) {
  const today = amount * spot / UNIT
  const cents = today < 100n * UNIT
  const percent = (value: bigint) => Number(value * 100_000n / (today * widest || 1n)) / 10 + '%'
  return <>
    <ul className="legend">
      <li className="paycheck">Paycheck</li>
      <li className="topup">Paid by Floor</li>
      <li className="line">Floor</li>
    </ul>
    <ol className="outcomes" style={{'--floor': percent(amount * floor / UNIT)} as CSSProperties}>
      {scenarios.map(([label, share]) => {
        const rate = spot * share / 100n
        const alone = amount * rate / UNIT
        const extra = payout(amount, floor, priceFromRate(rate)) * rate / UNIT
        return <li key={label}>
          <div className="scenario"><b>{label}</b><span>$1 buys {formatRate(rate)} {plural(currency)}</span></div>
          <div className="bar" aria-hidden="true">
            <i style={{width: percent(alone)}}/><i className="topup" style={{width: percent(extra)}}/>
          </div>
          <div className="total"><b>{local(currency, alone + extra, cents)}</b>
            {extra > 0n ? <span className="extra">{local(currency, extra, cents)} of it from Floor</span>
              : <span>Floor pays nothing</span>}</div>
        </li>
      })}
    </ol>
  </>
}
