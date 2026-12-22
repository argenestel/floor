import { useEffect, useState } from 'react'
import { Connect } from '../components/Connect'
import deployments from '../deployments.json'
import { contracts, type Policy } from '../lib/contracts'
import { formatRate, plural } from '../lib/currencies'
import { dollars, usd } from '../lib/format'
import { min, payout, rateFromPrice } from '../lib/math'
import { useRead, type Session } from '../lib/session'
import { nowSeconds } from '../lib/time'

// The ledger clock runs a few seconds behind, and settling before it reaches payday fails.
const LEDGER_LAG = 10
const PAGE = 20

function countdown(seconds: number) {
  const units: [number, string][] = [[86400,'day'],[3600,'hour'],[60,'minute'],[1,'second']]
  const first = units.findIndex(([size]) => seconds >= size)
  return units.slice(first, first + 2).map(([size, name], i) => {
    const n = Math.floor((i ? seconds % units[first][0] : seconds) / size)
    return n + ' ' + name + (n === 1 ? '' : 's')
  }).join(' ')
}

export function Floors({session}: {session: Session}) {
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

  function state(p: Policy): [string, string] {
    if (p.status === 1) return p.payout
      ? ['Paid ' + usd(p.payout), 'The dollar fell below the floor.']
      : ['No payout', 'The dollar stayed above the floor.']
    if (p.status === 2) return ['Fee refunded', 'No exchange rate was available for payday.']
    const left = Number(p.expiry) - now
    if (left <= -LEDGER_LAG) return ['Payday is here', 'Settle to check the final rate and get any payout.']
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
    <a className="primary" href="#/protect">Protect a paycheck</a>
  </div>
  return <>
    <ul className="floors">{policies.map(p => {
      const [title, detail] = state(p)
      return <li key={String(p.id)}>
        <div><h2>{dollars(p.amount)} paycheck</h2>
          <p>Floor of {formatRate(p.floor_rate)} {plural(p.currency)} per dollar</p>
          <p className="note">Floor #{String(p.id)}, payday {new Date(Number(p.expiry) * 1000)
            .toLocaleString('en-US', {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'})}</p></div>
        <div className={p.status === 1 && p.payout ? 'paid' : undefined}><b>{title}</b><p>{detail}</p></div>
        {p.status === 0 && Number(p.expiry) - now <= -LEDGER_LAG &&
          <button className="primary" disabled={busy} onClick={() => transact(async w => {
            const paid = await api.settle(w, p.id)
            return paid ? 'Floor #' + p.id + ' paid you ' + usd(paid) + '.'
              : 'Floor #' + p.id + ' is settled. There was no payout.'
          })}>Settle now</button>}
      </li>
    })}</ul>
    {!policies.length && <p>No older floors.</p>}
    <div className="pages">
      {start > 0 && <button className="secondary" onClick={() => setStart(start - PAGE)}>Newer floors</button>}
      {policies.length === PAGE && <button className="secondary" onClick={() => setStart(start + PAGE)}>Older floors</button>}
    </div>
    <p><a href={'https://stellar.expert/explorer/testnet/contract/' + config.vault}
      target="_blank" rel="noreferrer">View the contract on Stellar Expert</a></p>
  </>
}
