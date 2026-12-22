import { useEffect, useState } from 'react'
import { Connect } from '../components/Connect'
import { Paycheck } from '../components/Paycheck'
import deployments from '../deployments.json'
import { contracts, type Mode, type Policy } from '../lib/contracts'
import { formatRate, plural } from '../lib/currencies'
import { dollars, usd } from '../lib/format'
import { min, payout, rateFromPrice } from '../lib/math'
import { useRead, type Session } from '../lib/session'
import { nowSeconds } from '../lib/time'

// The ledger clock runs a few seconds behind, and settling before it reaches payday fails.
const LEDGER_LAG = 10
const PAGE = 20
// Our own test: a $100 floor on the demo vault that paid $0.63.
const PAID_EXAMPLE = 'https://stellar.expert/explorer/testnet/tx/2bb91b9645bc8f170e693390bc2856a8bbcb9237e428ae5377d4809583c83d4c'

function countdown(seconds: number) {
  const units: [number, string][] = [[86400,'day'],[3600,'hour'],[60,'minute'],[1,'second']]
  const first = units.findIndex(([size]) => seconds >= size)
  return units.slice(first, first + 2).map(([size, name], i) => {
    const n = Math.floor((i ? seconds % units[first][0] : seconds) / size)
    return n + ' ' + name + (n === 1 ? '' : 's')
  }).join(' ')
}

/** Where the paycheck ended up: resting on the floor, held up by a payout, or still above it. */
function Scene({policy}: {policy: Policy}) {
  const outcome = policy.status === 1 ? policy.payout ? 'paid' : 'above' : 'waiting'
  return <div className={'scene ' + outcome} aria-hidden="true">
    <Paycheck mood={outcome === 'waiting' ? 'calm' : 'happy'}/><i/></div>
}

export function Floors({session, switchMode}: {session: Session; switchMode: (mode: Mode) => void}) {
  const {mode, wallet, ready, revision, busy, transact} = session
  const [now, tick] = useState(nowSeconds)
  const [start, setStart] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick(nowSeconds()), 1000)
    return () => clearInterval(timer)
  }, [])
  const api = contracts(mode)
  const config = deployments[mode]
  const key = [mode,wallet?.address,revision,start].join()
  const list = useRead(!!wallet && ready && key, () => api.policies(wallet!.address, start))
  const policies = list.data ?? []
  const open = [...new Set(policies.filter(p => p.status === 0).map(p => p.currency))]
  const rates = useRead(open.length > 0 && [key,...open,Math.floor(now / config.resolution)].join(),
    async () => Object.fromEntries(await Promise.all(open.map(async c =>
      [c, await api.price(c).catch(() => undefined)] as const))))

  const other: Mode = mode === 'live' ? 'replay' : 'live'
  const elsewhere = useRead(!!wallet && !!list.data && !policies.length && !start && other + key,
    () => contracts(other).policies(wallet!.address, 0))

  function state(p: Policy): [string, string] {
    if (p.status === 1) return p.payout
      ? ['Paid ' + usd(p.payout), 'The dollar fell below your floor. The fee was ' + usd(p.premium) + '.']
      : ['No payout', 'The dollar stayed above your floor, so your paycheck didn’t need it. The fee was ' + usd(p.premium) + '.']
    if (p.status === 2) return ['Fee refunded', 'No exchange rate was available for payday.']
    const left = Number(p.expiry) - now
    if (left <= -LEDGER_LAG) return ['Payday is here', 'Get your result within a day. After that, you may only get your fee back.']
    if (left <= 0) return ['Payday is here', 'Recording the final rate…']
    const price = rates.data?.[p.currency]
    return ['Payday in ' + countdown(left), price
      ? 'At the current rate of ' + formatRate(rateFromPrice(price)) + ', it would pay '
        + usd(min(p.max_payout, payout(p.amount, p.floor_rate, price))) + '.'
      : rates.data ? 'The current rate isn’t available.' : 'Checking the current rate…']
  }

  if (!wallet) return <div className="panel empty">
    <h2>See your floors</h2>
    <p>Use the account you bought them with.</p>
    <Connect session={session}/>
  </div>
  if (!list.data) return <p>{list.error ?? 'Loading your floors…'}</p>
  if (!policies.length && !start) return <div className="panel empty">
    <h2>No floors yet</h2>
    <p>Floors you buy with {mode === 'live' ? 'live rates' : 'the fast demo'} appear here, with a countdown to payday.</p>
    {!!elsewhere.data?.length && <p><b>You have floors under {other === 'live' ? 'live rates' : 'the fast demo'}.</b> <button
      className="link" onClick={() => switchMode(other)}>Show them</button></p>}
    <a className="primary" href="#/protect">Protect a paycheck</a>
  </div>
  return <>
    <ul className="floors">{policies.map(p => {
      const [title, detail] = state(p)
      return <li key={String(p.id)}>
        <Scene policy={p}/>
        <div className={p.status === 1 && p.payout ? 'paid' : undefined}><h2>{title}</h2><p>{detail}</p></div>
        <div><h3>{dollars(p.amount)} paycheck</h3>
          <p>Floor of {formatRate(p.floor_rate)} {plural(p.currency)} per dollar</p>
          <p className="note">Floor #{String(p.id)}, payday {new Date(Number(p.expiry) * 1000)
            .toLocaleString('en-US', {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'})}</p></div>
        {p.status === 0 && Number(p.expiry) - now <= -LEDGER_LAG &&
          <button className="primary" disabled={busy} onClick={() => transact(async w => {
            const paid = await api.settle(w, p.id)
            return paid ? 'Floor #' + p.id + ' paid you ' + usd(paid) + '.'
              : 'No payout. The dollar stayed above floor #' + p.id + '.'
          })}>Get my result</button>}
      </li>
    })}</ul>
    {!policies.length && <p>No older floors.</p>}
    <div className="pages">
      {start > 0 && <button className="secondary" onClick={() => setStart(start - PAGE)}>Newer floors</button>}
      {policies.length === PAGE && <button className="secondary" onClick={() => setStart(start + PAGE)}>Older floors</button>}
    </div>
    {mode === 'replay' && policies.some(p => p.status === 1 && !p.payout) && <p>Want to see a payout? About a
      third of 10-day demo floors pay when set 1% below the rate. <a href="#/protect">Try another</a>, or <a
      href={PAID_EXAMPLE} target="_blank" rel="noreferrer">see one that paid</a> on Stellar Expert.</p>}
    <p><a href={'https://stellar.expert/explorer/testnet/contract/' + config.vault}
      target="_blank" rel="noreferrer">View the contract on Stellar Expert</a></p>
  </>
}
