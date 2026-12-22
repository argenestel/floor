import { useRef, type PointerEvent } from 'react'
import { decimal, local, usd } from '../lib/format'
import { BPS, UNIT, ceilDiv, payout, priceFromRate, min, max } from '../lib/math'

type Props = {
  currency: string; amount: bigint; spot: bigint; floor: bigint; rate: bigint; fee: bigint; step: bigint
  setFloor: (value: bigint) => void; setRate: (value: bigint) => void
}

export function Chart({currency, amount, spot, floor, rate, fee, step, setFloor, setRate}: Props) {
  const plot = useRef<HTMLDivElement>(null)
  const low = spot * 78n / 100n
  const high = spot * 112n / 100n
  const cost = fee * spot / UNIT
  const worth = (r: bigint) => amount * r / UNIT
  const benefit = (r: bigint) => payout(amount, floor, priceFromRate(r))
  const withFloor = (r: bigint) => (amount + benefit(r)) * r / UNIT - cost
  const left = floor * 10n / 11n
  const bottom = worth(low) - cost - worth(spot) / 50n
  const top = worth(high) + worth(spot) / 50n
  const fraction = (a: bigint, b: bigint) => Number(a * BPS / b) / 100
  const x = (r: bigint) => fraction(r - low, high - low)
  const y = (v: bigint) => fraction(top - v, top - bottom || 1n)
  const points = [low,left,floor,high].map(r => x(r) + ',' + y(withFloor(r))).join(' ')
  const digits = step === UNIT ? 0 : step === UNIT / 1000n ? 3 : 2

  // Fit roughly five grid lines on round local-money intervals.
  const gap = max(1n, (top-bottom) / 5n)
  const magnitude = 10n ** BigInt(String(gap).length - 1)
  const interval = max(1n,(gap + magnitude / 2n) / magnitude) * magnitude
  const ticks: bigint[] = []
  for (let v = ceilDiv(bottom,interval) * interval; v < top; v += interval) ticks.push(v)

  function slider(isFloor: boolean) {
    const value = isFloor ? floor : rate
    const start = isFloor ? ceilDiv(spot * 9n,10n) : low
    const end = isFloor ? spot * 99n / 100n : high
    const change = (n: bigint) => (isFloor ? setFloor : setRate)(min(end, max(start, n)))
    function move(e: PointerEvent) {
      const rect = plot.current!.getBoundingClientRect()
      const ratio = BigInt(Math.round((e.clientX - rect.left) * 10000 / rect.width))
      const raw = low + ratio * (high - low) / BPS
      change(raw <= start || raw >= end ? raw : (raw + step / 2n) / step * step)
    }
    return <div role="slider" tabIndex={0} className={isFloor ? 'handle floor' : 'handle payday'}
      style={{left:x(value) + '%', top: (isFloor ? y(withFloor(floor)) : 100) + '%'}}
      aria-label={isFloor ? 'Floor rate' : 'Payday rate'} aria-valuemin={Number(decimal(start,7))}
      aria-valuemax={Number(decimal(end,7))} aria-valuenow={Number(decimal(value,7))} aria-valuetext={decimal(value,4) + ' ' + currency}
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); move(e) }}
      onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e) }}
      onKeyDown={e => {
        const delta = e.shiftKey ? step * 10n : step
        const keys: Record<string,bigint> = {ArrowLeft:value-delta,ArrowDown:value-delta,
          ArrowRight:value+delta,ArrowUp:value+delta,Home:start,End:end}
        if (Object.hasOwn(keys,e.key)) {e.preventDefault(); change(keys[e.key])}
      }}>
      <i/><span>{isFloor ? 'Floor ' : ''}{decimal(value,digits)}</span>
    </div>
  }

  return <section className="visual" aria-label="Paycheck simulator">
    <div className="figures" aria-live="polite">
      <div><span className="key protected">With Floor</span><strong>{local(currency, withFloor(rate))}</strong></div>
      <div><span className="key bare">Without Floor</span><strong>{local(currency, worth(rate))}</strong></div>
      <div><span>Floor pays</span><strong>{usd(benefit(rate))}</strong></div>
    </div>
    <div className="graph">
      <div className="axis">Paycheck in {currency}</div>
      <div ref={plot} className="plot">
        {ticks.map(v => <div key={String(v)} className="grid" style={{top:y(v)+'%'}}>
          <span>{v >= 1000000n*UNIT ? decimal(v/1000000n,2)+'M' : decimal(v,interval < UNIT ? 2 : 0,true)}</span>
        </div>)}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <polygon points={points + ' 100,' + y(worth(high)) + ' 0,' + y(worth(low))} fill="url(#hatch)"/>
          <defs><pattern id="hatch" width="1.3" height="3" patternUnits="userSpaceOnUse">
            <path d="M0 3L1.3 0" stroke="var(--green)" strokeOpacity=".35" strokeWidth=".22"/>
          </pattern></defs>
          <path d={'M0 '+y(worth(low))+'L100 '+y(worth(high))} stroke="#747779" strokeWidth="2.5" strokeDasharray="7 6"/>
          <polyline points={points} stroke="var(--green)" strokeWidth="4" fill="none"/>
          <line x1={x(left)} y1={y(withFloor(floor))} x2={x(floor)} y2={y(withFloor(floor))} stroke="var(--green)" strokeWidth="12"/>
          <line x1={x(rate)} x2={x(rate)} y1="0" y2="100" stroke="currentColor" strokeDasharray="4 4" strokeWidth="1.6"/>
        </svg>
        {[low,spot*86n/100n,spot*95n/100n,spot*104n/100n,high].map(t =>
          <span key={String(t)} className="tick" style={{left:x(t)+'%',visibility:Math.abs(x(t)-x(rate))<18?'hidden':'visible'}}>{decimal(t,digits)}</span>)}
        <b className="dot" style={{left:x(rate)+'%',top:y(worth(rate))+'%'}}/>
        <b className="dot filled" style={{left:x(rate)+'%',top:y(withFloor(rate))+'%'}}/>
        {slider(true)}{slider(false)}
      </div>
      <div className="axis bottom">Payday rate ({currency} per $1)</div>
    </div>
    <p className="hint">Drag yellow to change the payday rate. Drag green to set the floor.</p>
  </section>
}
