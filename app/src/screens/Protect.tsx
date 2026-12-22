import { useEffect, useState } from 'react'
import { Chart } from '../components/Chart'
import deployments from '../deployments.json'
import { contracts, validAccount } from '../lib/contracts'
import { decimal, exact, local, parse, usd } from '../lib/format'
import { UNIT, min, max, premium, priceFromRate, rateFromPrice } from '../lib/math'
import { useRead, type Session } from '../lib/session'
import { expiry, nowSeconds, reopens } from '../lib/time'

const currencies: Record<string, [string, bigint]> = {
  BRL: ['Brazilian real', 55000000n], MXN: ['Mexican peso', 190000000n],
  EUR: ['Euro', 9200000n], ARS: ['Argentine peso', 12000000000n],
}
type Props = { prefill?: URLSearchParams; session: Session; currency: string; setCurrency: (c: string) => void }

export function Protect({prefill, session, currency, setCurrency}: Props) {
  const {mode, ready, revision, busy, transact} = session
  const replay = mode === 'replay'
  const api = contracts(mode)
  const config = deployments[mode]
  const days = replay ? [10,20,30] : [7,14,30]
  const [daysOut, choose] = useState(days[1])
  const [paycheck, edit] = useState(prefill?.get('amount') ?? '1000')
  const [worker, setWorker] = useState(prefill?.get('worker') ?? '')
  const invalid = !!prefill && !validAccount(worker)
  const [now, tick] = useState(nowSeconds)
  const [target, setTarget] = useState<bigint>()
  const [payday, setPayday] = useState<bigint>()
  useEffect(() => {
    const timer = setInterval(() => tick(nowSeconds()), 1000)
    return () => clearInterval(timer)
  }, [])
  const closed = !replay && reopens(now)
  const due = expiry(now, daysOut, config.resolution, replay)
  const refresh = Math.floor(now / config.resolution)
  const feed = useRead(ready && [mode,currency,refresh,revision].join(), () => api.price(currency))
  const [sample, setSample] = useState(currencies[currency][1])
  useEffect(() => { if (feed.data) setSample(rateFromPrice(feed.data)) }, [feed.data])
  const spot = feed.data ? rateFromPrice(feed.data) : sample
  const amount = parse(paycheck)
  const floor = min(spot, max(spot * 9n / 10n, target ?? spot * 96n / 100n))
  const rate = min(spot * 112n / 100n, max(spot * 78n / 100n, payday ?? spot * 91n / 100n))
  const terms = {amount, currency, floor, expiry: due}
  const quote = useRead(ready && !closed && amount > 0n && !!feed.data &&
    [mode, currency, floor, amount, due, revision, refresh].join(), () => api.quote(terms), 280)
  const estimate = premium(amount, floor, feed.data ?? priceFromRate(spot), BigInt(daysOut), 360n, 2000n, 1000n, 5000n)
  const fee = quote.data?.premium ?? estimate
  const delta = spot / 100n
  const price = quote.data ? '$' + exact(fee) : usd(fee)
  return <div className="slip">
    <Chart {...{currency,amount,spot,floor,rate,fee}} setFloor={setTarget} setRate={setPayday}/>
    <section className="controls" aria-label="Paycheck details">
      {prefill && <label>Worker’s Stellar address
        <span className="field"><input placeholder="G…" autoComplete="off" value={worker}
          onChange={e => setWorker(e.target.value.trim())}/></span>
        {invalid && worker && <small>Enter the full Stellar account address starting with G.</small>}
      </label>}
      <label>Paycheck in USD
        <span className="field">$<input aria-label="Paycheck in USD" inputMode="decimal" value={paycheck}
          onChange={e => edit(e.target.value)}/><small>USD</small></span>
      </label>
      {!amount && <small>Enter a positive amount with up to seven decimal places.</small>}
      <label>I spend in
        <span className="field currency">
          <span className="flag" aria-hidden="true">{{BRL:'🇧🇷',MXN:'🇲🇽',EUR:'🇪🇺',ARS:'🇦🇷'}[currency]}</span>
          <select value={currency} onChange={e => {
            setCurrency(e.target.value); setSample(currencies[e.target.value][1]); setPayday(undefined); setTarget(undefined)
          }}>{config.currencies.map(c => <option key={c} value={c}>{currencies[c][0]} ({c})</option>)}</select>
        </span>
      </label>
      <div>
        <div className="row"><span>My floor</span><small>{feed.data ? 'Current' : 'Sample'} rate {decimal(spot,3)}</small></div>
        <div className="field stepper">
          <button aria-label="Lower floor" disabled={floor <= spot * 9n / 10n} onClick={() => setTarget(floor-delta)}>−</button>
          <strong>{decimal(floor,spot < UNIT ? 4 : 3)} <small>{currency} per $1</small></strong>
          <button aria-label="Raise floor" disabled={floor >= spot} onClick={() => setTarget(floor+delta)}>+</button>
        </div>
      </div>
      <div>
        <div className="row">Payday<small>{replay ? daysOut * 10 + ' seconds' :
          new Date(due*1000).toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric', timeZone:'UTC'}) + ' UTC'}</small></div>
        <div className="days">{days.map(d => <button key={d} aria-pressed={d===daysOut} onClick={() => choose(d)}>{d} days</button>)}</div>
      </div>
      <div className="summary">
        <div className="row">{quote.data ? 'Fee' : 'Estimated fee'} <b>{price}</b></div>
        {prefill && <div className="row">Worker gets now <b>{usd(amount - fee)}</b></div>}
        <div className="row">Most Floor pays <b>{usd(quote.data?.max_payout ?? amount/10n)}</b></div>
      </div>
      {(closed || quote.error || feed.error) && <small>{closed ? 'Sales reopen Sunday at 22:00 UTC.' : quote.error || feed.error}</small>}
      <button className="primary" disabled={!quote.data || busy || invalid} onClick={() => transact(async w => {
        const id = await api.purchase(w, terms, fee, prefill ? worker : undefined)
        if (prefill) return 'Paycheck sent with floor #' + id + '.'
        return 'Floor #' + id + ' purchased. Open My floors to track it.'
      })}>{prefill ? 'Send ' + usd(amount) + ' including ' + price + ' fee' : 'Protect my paycheck for ' + price}</button>
    </section>
    <div className="explanation">
      <b>What if the dollar drops further?</b> Floor pays up to 10% of your paycheck. After that, its value can fall
      all the way to {local(currency,0n)}. {prefill ? 'The worker pays' : 'You pay'} the fee of {local(currency,fee * spot/UNIT)}, included in “With Floor”.
      {!quote.data && ' The fee estimate assumes 20% volatility and a half-full vault.'}
    </div>
  </div>
}
