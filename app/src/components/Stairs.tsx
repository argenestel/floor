import { useEffect, useRef, useState } from 'react'
import { formatRate, plural } from '../lib/currencies'
import { compact, local } from '../lib/format'
import { UNIT, payout, priceFromRate } from '../lib/math'
import { Paycheck } from './Paycheck'

const scenarios: [string, string, bigint][] = [
  ['the dollar rises 5%', '+5%', 105n], ['the dollar doesn’t move', '0%', 100n], ['the dollar falls 5%', '−5%', 95n],
  ['the dollar falls 10%', '−10%', 90n], ['the dollar falls 15%', '−15%', 85n],
]
// The steps cover 76% to 106% of today's value. Drawn from zero, they would all look the same height.
const lowest = 76n
const highest = 106n
const FIRST = 3

type Props = {
  currency: string; amount: bigint; spot: bigint; floor: bigint; paying: boolean
  /** Shown in place of the numbers while there are none. */
  waiting?: string
}

/** Five possible paydays as a staircase. The floor is a beam that stops the paycheck going further down. */
export function Stairs({currency, amount, spot, floor, paying, waiting}: Props) {
  const [chosen, choose] = useState(0)
  const touched = useRef(false)
  // Once, on arrival, the paycheck walks down until the floor catches it.
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return choose(FIRST)
    const timers = [1,2,3].map(step => setTimeout(() => touched.current || choose(step), 500 + step * 420))
    return () => timers.forEach(clearTimeout)
  }, [])

  // The shape only depends on percentages, so any amount draws it while the real one is missing.
  const shown = waiting ? 1000n * UNIT : amount
  const today = shown * spot / UNIT
  const target = shown * floor / UNIT
  const cents = today < 100n * UNIT
  const money = (value: bigint) => local(currency, value, cents)
  const height = (value: bigint) =>
    Number((value * 100n - today * lowest) * 10_000n / (today * (highest - lowest))) / 100
  const steps = scenarios.map(([label, move, share]) => {
    const rate = spot * share / 100n
    const alone = shown * rate / UNIT
    const paid = payout(shown, floor, priceFromRate(rate))
    const extra = paid * rate / UNIT
    const total = alone + extra
    // At the limit the payout can still just about reach the floor. Ignore rounding.
    return {label, move, rate, alone, extra, total, short: total * 1000n < target * 999n}
  })
  const step = steps[chosen]
  const broken = steps[4].short
  const their = paying ? 'The worker’s' : 'Your'
  const they = paying ? 'they' : 'you'

  return <section className="stairs" aria-label="What happens on payday">
    <div className="story" aria-live="polite">
      {waiting ? <h2>{waiting}</h2> : <>
        <h2>If {step.label}, {they} have <strong>{money(step.total)}</strong></h2>
        <p>$1 buys {formatRate(step.rate)} {plural(currency)}. {!step.extra
          ? their + ' paycheck is above the floor, so Floor adds nothing.'
          : their + ' paycheck alone is worth ' + money(step.alone) + '. Floor adds ' + money(step.extra)
            + (step.short ? ', the most it can.' : '.')}</p>
      </>}
    </div>
    <div className="rise">
      {steps.map((s, i) => <button type="button" className="step" key={s.move} disabled={!!waiting} aria-pressed={i === chosen}
        aria-label={'If ' + s.label + ': ' + money(s.total)}
        onClick={() => { touched.current = true; choose(i) }}>
        <i style={{height: height(s.alone) + '%'}}/>
        {s.extra > 0n && <i className="topup" style={{bottom: height(s.alone) + '%', height: height(s.total) - height(s.alone) + '%'}}/>}
        <span><b>{s.move}</b>{waiting ? '…' : compact(s.total, cents)}
          <small>{!waiting && s.extra > 0n && '+' + compact(s.extra, cents)}</small></span>
      </button>)}
      <div className={broken ? 'beam broken' : 'beam'} style={{top: 100 - height(target) + '%'}}>
        <span>{paying ? 'Worker’s floor' : 'Your floor'}</span>{!waiting && <b>{money(target)}</b>}
      </div>
      <div className="walker" style={{left: chosen * 20 + 10 + '%', bottom: height(step.total) + '%'}}>
        <Paycheck mood={step.short ? 'worried' : 'happy'}/></div>
    </div>
  </section>
}
