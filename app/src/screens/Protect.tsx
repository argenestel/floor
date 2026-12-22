import { useEffect, useState } from 'react'
import { Connect } from '../components/Connect'
import { Outcomes } from '../components/Outcomes'
import deployments from '../deployments.json'
import { contracts, isPriceChange, validAccount, type Quote } from '../lib/contracts'
import { currencies, formatRate, plural } from '../lib/currencies'
import { dollars, local, parse, usd } from '../lib/format'
import { UNIT, ceilDiv, maxFee, premium, priceFromRate, rateFromPrice } from '../lib/math'
import { useRead, type Session } from '../lib/session'
import { sampleWorker, type Wallet } from '../lib/wallet'
import { expiry, nowSeconds, reopens } from '../lib/time'

const CENT = UNIT / 100n
// The contract sells floors 0–10% below the rate. Stay inside that so a small move can't void an order.
const CLOSEST = 1
const FURTHEST = 9
// The contract's minimum.
const SMALLEST = 10n * UNIT

// `below` is how far under today's rate the floor sits, in percent.
export type Draft = { paycheck: string; worker: string; below: number }
type Props = {
  paying: boolean; session: Session; draft: Draft; edit: (change: Partial<Draft>) => void
  currency: string; setCurrency: (c: string) => void
}

export function Protect({paying, session, draft, edit, currency, setCurrency}: Props) {
  const {mode, wallet, funds, ready, revision, busy, transact} = session
  const {paycheck, worker, below} = draft
  const replay = mode === 'replay'
  const api = contracts(mode)
  const config = deployments[mode]
  const days = replay ? [10,20,30] : [7,14,30]
  const [daysOut, chooseDays] = useState(days[replay ? 0 : 1])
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
  const floorUnder = (rate: bigint) => ceilDiv(rate * BigInt(100 - below), 100n)
  const floor = floorUnder(spot)

  const loading = !known && !feed.error
  const amount = parse(paycheck)
  const tooSmall = amount < SMALLEST
  const terms = {amount, currency, floor, expiry: due}
  const quote = useRead(ready && !closed && !tooSmall && !!feed.data &&
    [mode, currency, floor, amount, due, revision, refresh].join(), () => api.quote(terms), 280)
  // While a new price loads, keep the last one for the same choices so the button doesn't flicker.
  const choices = [currency, amount, below, daysOut].join()
  const [held, hold] = useState<{choices: string; quote: Quote}>()
  useEffect(() => { if (quote.data) hold({choices, quote: quote.data}) }, [quote.data])
  const offer = quote.data ?? (held?.choices === choices && !quote.error ? held.quote : undefined)
  const fee = offer?.premium ?? premium(amount, floor, priceFromRate(spot),
    BigInt(daysOut), 360n, 2000n, 1000n, 5000n)
  const most = offer?.max_payout ?? amount / 10n
  const upToCent = (value: bigint) => usd(ceilDiv(value, CENT) * CENT)
  const price = upToCent(fee)
  const target = local(currency, amount * floor / UNIT, amount * spot / UNIT < 100n * UNIT)
  // Past this fall the payout is at its limit of 10% of the paycheck.
  const limit = Math.round(100 - (100 - below) / 1.1)
  const badWorker = paying && !validAccount(worker)
  const problem = tooSmall ? undefined : closed ? 'Currency markets are closed for the weekend. Sales reopen Sunday at 22:00 UTC.'
    : funds != null && funds < (paying ? amount : fee) ? 'You have ' + usd(funds) + ' in test dollars, which isn’t enough for this.'
    : quote.error ?? (feed.error && 'Couldn’t load the exchange rate, so these numbers use a sample rate.')

  const highestFee = maxFee(fee, replay)
  // The demo's rate jumps every 10 seconds, too fast to buy at the one on screen. Use the newest instead.
  // It can still jump while the purchase confirms, so try a few times.
  async function purchase(w: Wallet, tries = replay ? 4 : 1): Promise<bigint> {
    const latest = replay ? {...terms, floor: floorUnder(rateFromPrice(await api.price(currency))),
      expiry: expiry(nowSeconds(), daysOut, config.resolution, true)} : terms
    try { return await api.purchase(w, latest, highestFee, paying ? worker : undefined) }
    catch (e) {
      if (tries > 1 && isPriceChange(e)) return purchase(w, tries - 1)
      throw e
    }
  }
  const rate = formatRate(floor) + ' ' + plural(currency)

  return <>
    <div className="protect">
      <section className="summary" aria-label="Your floor">
        {loading ? <h2>Loading {replay ? 'the demo' : 'today’s'} rate…</h2>
          : tooSmall ? <h2>Enter a paycheck to see {paying ? 'the' : 'your'} floor</h2> : <>
          <h2>{paying ? 'The worker’s' : 'Your'} floor is <strong>{target}</strong></h2>
          <p>It costs {price} today. If a dollar buys less than {rate} on payday, Floor
            pays {paying ? 'the worker' : 'you'} the difference, up to {dollars(most)}.</p>
        </>}
      </section>

      <form className="panel" aria-label="Paycheck details" onSubmit={e => {
        e.preventDefault()
        transact(async w => {
          const id = await purchase(w)
          if (paying) return 'Paycheck sent, protected by floor #' + id + '.'
          location.hash = '#/floors'
          return 'Floor #' + id + ' bought. After payday, choose Get my result.'
        })
      }}>
        {paying && <label>Worker’s Stellar address
          <span className="field"><input placeholder="G…" autoComplete="off" spellCheck={false} value={worker}
            aria-invalid={!!worker && badWorker} onChange={e => edit({worker: e.target.value.trim()})}/></span>
          {badWorker && worker && <span className="problem">Enter the full address. It starts with G and has 56 characters.</span>}
          {!worker && <button type="button" className="link" onClick={() => edit({worker: sampleWorker()})}>Use a made-up address to try it</button>}
        </label>}
        <div className="pair">
          <label>{paying ? 'Paycheck' : 'My paycheck'}
            <span className="field">$<input aria-label={paying ? 'Paycheck' : 'My paycheck'} inputMode="decimal" value={paycheck} aria-invalid={tooSmall}
              onChange={e => edit({paycheck: e.target.value})}/></span>
          </label>
          <label>{paying ? 'Worker spends in' : 'I spend in'}
            <span className="field"><select value={currency} onChange={e => setCurrency(e.target.value)}>
              {config.currencies.map(c => <option key={c} value={c}>{currencies[c].name}</option>)}
            </select></span>
          </label>
        </div>
        {tooSmall && <p className="problem" role="alert">{amount ? 'The smallest paycheck is $10.'
          : 'Enter an amount in dollars, such as 1000 or 1,000.50.'}</p>}
        <fieldset>
          <legend>{paying ? 'Protect it for' : 'Payday in'}</legend>
          <div className="days">{days.map(d => <button type="button" key={d} aria-pressed={d === daysOut}
            onClick={() => chooseDays(d)}>{d} days{replay && <small>{d * 10} seconds</small>}</button>)}</div>
        </fieldset>
        <label>{paying ? 'Worker’s floor' : 'My floor'}
          <span className="setting">{loading ? 'Loading…' : <><b>{formatRate(floor)}</b> {plural(currency)} per dollar</>}</span>
          <input type="range" min={CLOSEST} max={FURTHEST} value={FURTHEST + CLOSEST - below}
            aria-label={paying ? 'Worker’s floor' : 'My floor'} aria-valuetext={rate + ' per dollar'}
            onChange={e => edit({below: FURTHEST + CLOSEST - Number(e.target.value)})}/>
          <span className="ends"><span>Lower fee</span><span>More protection</span></span>
          {!loading && <span className="note">{below}% below {known ? replay ? 'the demo’s' : 'today’s' : 'a sample'} rate of {formatRate(spot)}</span>}
        </label>
        <dl>
          <div><dt>{offer ? 'Fee, paid now' : 'Estimated fee'}</dt><dd>{loading || tooSmall ? '…' : price}</dd></div>
          {paying && <div><dt>Worker gets now</dt><dd>{loading || tooSmall ? '…' : usd(amount - fee)}</dd></div>}
        </dl>
        {problem && <p className="problem">{problem}</p>}
        {wallet ? <button className="primary" disabled={!offer || busy || badWorker || !!problem}>
          {paying && !worker ? 'Add the worker’s address to send' : paying ? 'Send ' + dollars(amount)
            : offer ? 'Protect my ' + dollars(amount) + ' for ' + price : 'Protect my paycheck'}</button>
          : <Connect session={session}/>}
        {wallet && offer && <p className="note">{replay ? 'The demo rate changes every 10 seconds. Your floor and fee use the newest one when you buy.'
          : 'The fee moves with the exchange rate.'} You’ll never pay more than {upToCent(highestFee)}.</p>}
        {!paying && <p className="note"><b>Come back within a day of payday</b> to get your result. After that,
          you may only get your fee back.</p>}
      </form>

      {!loading && !tooSmall && <section className="payday" aria-label="What happens on payday">
        <h2>What {paying ? 'the' : 'your'} paycheck would be worth on payday</h2>
        <Outcomes {...{currency, amount, spot, floor}}/>
        <p className="note">Floor pays at most 10% of the paycheck, {dollars(most)} here. If the dollar falls more than
          about {limit}%, {paying ? 'the worker ends' : 'you end'} up below the floor. These totals are before
          the {price} fee.</p>
      </section>}
    </div>

    {!paying && <section className="how">
      <h2>How it works</h2>
      <ol>
        <li><h3>Choose your floor</h3><p>Pay a small fee once. The most Floor could owe you is set aside in a Stellar contract right away.</p></li>
        <li><h3>Come back after payday</h3><p>Open My floors within a day and choose Get my result. The contract looks up the payday rate from {replay ? 'our replay of 2025 rates' : 'Reflector, an independent price feed'}.</p></li>
        <li><h3>Get the difference</h3><p>If the dollar is below your floor, you’re paid in dollars. If it isn’t, you get no payout and the fee is spent.</p></li>
      </ol>
    </section>}
  </>
}
