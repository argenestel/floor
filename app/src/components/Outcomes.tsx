import { formatRate, plural } from '../lib/currencies'
import { compact, local } from '../lib/format'
import { UNIT, payout, priceFromRate } from '../lib/math'

const scenarios: [string, string, bigint][] = [
  ['Dollar rises 5%', '+5%', 105n], ['Dollar doesn’t move', '0%', 100n], ['Dollar falls 5%', '−5%', 95n],
  ['Dollar falls 10%', '−10%', 90n], ['Dollar falls 15%', '−15%', 85n],
]
// The steps cover 79% to 108% of today's value. Drawn from zero, they would all look the same height.
const lowest = 79n
const highest = 108n

type Props = { currency: string; amount: bigint; spot: bigint; floor: bigint }

/**
 * Five paydays as descending steps, with the floor as one solid line across them. Green is what Floor adds.
 * The picture is decoration for the list below it, which holds every number.
 */
export function Outcomes({currency, amount, spot, floor}: Props) {
  const today = amount * spot / UNIT
  const target = amount * floor / UNIT
  const cents = today < 100n * UNIT
  const height = (value: bigint) =>
    Number((value * 100n - today * lowest) * 10_000n / (today * (highest - lowest))) / 100
  const rows = scenarios.map(([label, move, share]) => {
    const rate = spot * share / 100n
    const alone = amount * rate / UNIT
    const paid = payout(amount, floor, priceFromRate(rate))
    const extra = paid * rate / UNIT
    return {label, move, rate, alone, extra, total: alone + extra, limited: paid === amount / 10n}
  })
  return <>
    <div className="steps" aria-hidden="true">
      <div className="plot">
        {rows.map(r => <div className="step" key={r.move}>
          <i className="alone" style={{height: height(r.alone) + '%'}}/>
          {r.extra > 0n && <i className="topup" style={{bottom: height(r.alone) + '%', height: height(r.total) - height(r.alone) + '%'}}>
            {height(r.total) - height(r.alone) > 12 && '+' + compact(r.extra)}</i>}
          <b className={r.limited ? 'short' : undefined}
            style={{bottom: Math.max(height(r.total), r.extra ? height(target) : 0) + '%'}}>{compact(r.total)}</b>
        </div>)}
        <div className="line" style={{bottom: height(target) + '%'}}><span>Floor</span></div>
      </div>
      <div className="moves">{rows.map(r => <span key={r.move}>{r.move}</span>)}</div>
    </div>
    <ul className="legend">
      <li>Paycheck in {plural(currency)}</li>
      <li className="topup">Added by Floor</li>
    </ul>
    <ol className="outcomes">{rows.map(r => <li key={r.move}>
      <b>{r.label}</b>
      <span>$1 buys {formatRate(r.rate)}</span>
      <span className={r.extra ? 'extra' : undefined}>{r.extra
        ? 'Floor adds ' + local(currency, r.extra, cents) + (r.limited ? ' (max)' : '') : 'Floor adds nothing'}</span>
      <b className="total">{local(currency, r.total, cents)}</b>
    </li>)}</ol>
  </>
}
