import { useEffect, useState } from 'react'
import { Connect } from '../components/Connect'
import { Outcomes } from '../components/Outcomes'
import deployments from '../deployments.json'
import { contracts, validAccount } from '../lib/contracts'
import { currencies, formatRate, plural } from '../lib/currencies'
import { dollars, local, parse, usd } from '../lib/format'
import { UNIT, ceilDiv, maxFee, premium, priceFromRate, rateFromPrice } from '../lib/math'
import { useRead, type Session } from '../lib/session'
import { expiry, nowSeconds, reopens } from '../lib/time'

const CENT = UNIT / 100n
// The contract sells floors 0–10% below the rate. Stay inside that so a small move can't void an order.
const CLOSEST = 1
const FURTHEST = 9

type Props = { prefill?: URLSearchParams; session: Session; currency: string; setCurrency: (c: string) => void }

export function Protect({prefill, session, currency, setCurrency}: Props) {
  const {mode, wallet, ready, revision, busy, transact} = session
  const replay = mode === 'replay'
  const paying = !!prefill
  const api = contracts(mode)
  const config = deployments[mode]
  const days = replay ? [10,20,30] : [7,14,30]
  const [daysOut, chooseDays] = useState(days[1])
  const [paycheck, setPaycheck] = useState(prefill?.get('amount') ?? '1000')
  const [worker, setWorker] = useState(prefill?.get('worker') ?? '')
  const [below, setBelow] = useState(4)
  const [now, tick] = useState(nowSeconds)
  useEffect(() => {
    const timer = setInterval(() => tick(nowSeconds()), 1000)
    return () => clearInterval(timer)
  }, [])

  const closed = !replay && !!reopens(now)
  const due = expiry(now, daysOut, config.resolution, replay)
  const refresh = Math.floor(now / config.resolution)
  const feed = useRead(!!config.oracle && [mode,currency,refresh,revision].join(), () => api.price(currency))
  // Keep showing the last rate while the next one loads.
  const [last, setLast] = useState<{currency: string; rate: bigint}>()
  useEffect(() => { if (feed.data) setLast({currency, rate: rateFromPrice(feed.data)}) }, [feed.data])
  const known = feed.data ? rateFromPrice(feed.data) : last?.currency === currency ? last.rate : undefined
  const spot = known ?? currencies[currency].sample
  const floor = ceilDiv(spot * BigInt(100 - below), 100n)

  const amount = parse(paycheck)
  const terms = {amount, currency, floor, expiry: due}
  const quote = useRead(ready && !closed && amount > 0n && !!feed.data &&
    [mode, currency, floor, amount, due, revision, refresh].join(), () => api.quote(terms), 280)
  const fee = quote.data?.premium ?? premium(amount, floor, priceFromRate(spot),
    BigInt(daysOut), 360n, 2000n, 1000n, 5000n)
  const most = quote.data?.max_payout ?? amount / 10n
  const upToCent = (value: bigint) => usd(ceilDiv(value, CENT) * CENT)
  const price = upToCent(fee)
  const target = local(currency, amount * floor / UNIT, amount * spot / UNIT < 100n * UNIT)
  // Past this fall the payout is at its limit of 10% of the paycheck.
  const limit = Math.round(100 - (100 - below) / 1.1)
  const badWorker = paying && !validAccount(worker)
  const problem = closed ? 'Currency markets are closed for the weekend. Sales reopen Sunday at 22:00 UTC.'
    : quote.error ?? (feed.error && 'Couldn’t load the exchange rate, so these numbers use a sample rate.')

  return <>
    <div className="columns">
      <form className="panel" aria-label="Paycheck details" onSubmit={e => {
        e.preventDefault()
        transact(async w => {
          const id = await api.purchase(w, terms, fee, paying ? worker : undefined)
          if (paying) return 'Paycheck sent, protected by floor #' + id + '.'
          location.hash = '#/floors'
          return 'Floor #' + id + ' bought. Your paycheck is protected.'
        })
      }}>
        {paying && <label>Worker’s Stellar address
          <span className="field"><input placeholder="G…" autoComplete="off" spellCheck={false} value={worker}
            onChange={e => setWorker(e.target.value.trim())}/></span>
          {badWorker && worker && <span className="problem">Enter the full address. It starts with G and has 56 characters.</span>}
        </label>}
        <label>{paying ? 'Paycheck' : 'My paycheck'}
          <span className="field">$<input aria-label="Paycheck in dollars" inputMode="decimal" value={paycheck}
            onChange={e => setPaycheck(e.target.value)}/></span>
          {!amount && <span className="problem">Enter an amount, such as 1000.</span>}
        </label>
        <label>{paying ? 'Worker spends in' : 'I spend in'}
          <span className="field"><span aria-hidden="true">{currencies[currency].flag}</span>
            <select value={currency} onChange={e => setCurrency(e.target.value)}>
              {config.currencies.map(c => <option key={c} value={c}>{currencies[c].name}</option>)}
            </select>
          </span>
        </label>
        <fieldset>
          <legend>Payday in</legend>
          <div className="days">{days.map(d => <button type="button" key={d} aria-pressed={d === daysOut}
            onClick={() => chooseDays(d)}>{d} days{replay && <small>{d * 10} seconds</small>}</button>)}</div>
        </fieldset>
        <label>{paying ? 'Worker’s floor' : 'My floor'}
          <span className="setting"><b>{formatRate(floor)}</b> {plural(currency)} per dollar</span>
          <input type="range" aria-label="Floor rate" min={CLOSEST} max={FURTHEST} value={FURTHEST + CLOSEST - below}
            aria-valuetext={formatRate(floor) + ' ' + plural(currency) + ' per dollar'}
            onChange={e => setBelow(FURTHEST + CLOSEST - Number(e.target.value))}/>
          <span className="ends"><span>Lower fee</span><span>More protection</span></span>
          <span className="note">{below}% below {known ? replay ? 'the demo’s' : 'today’s' : 'a sample'} rate of {formatRate(spot)}</span>
        </label>
        <dl>
          <div className="target"><dt>Floor for this paycheck</dt><dd>{target}</dd></div>
          <div><dt>{quote.data ? 'Fee, paid now' : 'Estimated fee'}</dt><dd>{price}</dd></div>
          {paying && <div><dt>Worker gets now</dt><dd>{usd(amount - fee)}</dd></div>}
          <div><dt>Most Floor can pay</dt><dd>{dollars(most)}</dd></div>
        </dl>
        {quote.data && <p className="note">The fee can move a little while you confirm. You’ll never pay more
          than {upToCent(maxFee(fee))}.</p>}
        {problem && <p className="problem">{problem}</p>}
        {wallet ? <button className="primary" disabled={!quote.data || busy || badWorker}>
          {paying && !worker ? 'Add the worker’s address to send' : paying ? 'Send ' + dollars(amount) : 'Protect my paycheck for ' + price}</button>
          : <Connect session={session}/>}
      </form>

      <section className="result" aria-label="What happens on payday">
        <h2>{paying ? 'The worker’s' : 'Your'} floor is <strong>{target}</strong></h2>
        <p>If a dollar buys less than {formatRate(floor)} {plural(currency)} on payday, Floor
          pays {paying ? 'the worker' : 'you'} the difference, up to {dollars(most)}.
          That covers a fall of about {limit}%. A bigger one takes {paying ? 'them' : 'you'} below the floor.</p>
        <h3>What the paycheck would be worth on payday</h3>
        <Outcomes {...{currency, amount, spot, floor}}/>
        <p className="note">These totals are before the {price} fee.</p>
      </section>
    </div>

    {!paying && <section className="how">
      <h2>How it works</h2>
      <ol>
        <li><h3>Choose your floor</h3><p>Pay a small fee once. The most Floor could owe you is set aside in a Stellar contract right away.</p></li>
        <li><h3>Settle after payday</h3><p>Open My floors and choose Settle now. The contract checks the payday rate from {replay ? 'our replay of 2025 rates' : 'the Reflector price feed'}. Do it within a day, or you may only get your fee back.</p></li>
        <li><h3>Get the difference</h3><p>If the dollar is below your floor, you’re paid in dollars. If it isn’t, you get no payout and the fee is spent.</p></li>
      </ol>
    </section>}
  </>
}
