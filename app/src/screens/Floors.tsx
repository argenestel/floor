import { useEffect, useState } from 'react'
import deployments from '../deployments.json'
import { contracts, type Policy } from '../lib/contracts'
import { exact, usd } from '../lib/format'
import { min, payout } from '../lib/math'
import { useRead, type Session } from '../lib/session'
import { nowSeconds } from '../lib/time'

// The ledger clock runs a few seconds behind, and settling before it reaches payday fails.
const LEDGER_LAG = 10

function countdown(seconds: number) {
  const d = Math.floor(seconds / 86400)
  const time = new Date(seconds * 1000).toISOString().slice(11,19)
  return (d ? d + 'd ' : '') + time
}

export function Floors({session}: {session: Session}) {
  const {mode, wallet, ready, revision, busy, transact} = session
  const [now, tick] = useState(nowSeconds)
  const [start, setStart] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick(nowSeconds()),1000)
    return () => clearInterval(timer)
  }, [])
  const api = contracts(mode)
  const config = deployments[mode]
  const key = [mode,wallet?.address,revision,start].join()
  const list = useRead(!!wallet && ready && key, () => api.policies(wallet!.address,start))
  const policies = list.data ?? []
  const currencies = [...new Set(policies.filter(p => p.status === 0).map(p => p.currency))]
  const rates = useRead(currencies.length > 0 && [key,...currencies,Math.floor(now/config.resolution)].join(),
    async () => Object.fromEntries(await Promise.all(currencies.map(async c =>
      [c,await api.price(c).catch(() => undefined)] as const))))
  function result(p: Policy) {
    if (p.status === 1) return 'Paid $' + exact(p.payout)
    if (p.status === 2) return 'Fee refunded to payer'
    const price = rates.data?.[p.currency]
    return price ? 'At today’s rate ' + usd(min(p.max_payout, payout(p.amount,p.floor_rate,price)))
      : rates.data ? 'Current rate unavailable' : 'Checking rate…'
  }
  return <section className="paper">
    {!ready ? <p>Floors will appear here after deployment. <a href="#/protect">Try the simulator</a></p>
      : !wallet ? <p>Connect your wallet or try a demo account to see your floors.</p>
      : list.error ? <p>{list.error}</p>
      : !list.data ? <p>Loading floors…</p>
      : !policies.length ? <p>{start ? 'No older floors.' : 'No floors yet.'} <a href="#/protect">Protect a paycheck</a></p>
      : policies.map(p => {
        const left = Number(p.expiry) - now
        return <article className="policy" key={String(p.id)}>
          <div><h2>{usd(p.amount)} in {p.currency}</h2>
            <p>Floor #{String(p.id)} at {exact(p.floor_rate)} {p.currency} per $1</p>
            <a href={'https://stellar.expert/explorer/testnet/contract/' + config.vault}
              target="_blank" rel="noreferrer">View vault on Stellar Expert</a>
          </div>
          <div>{p.status === 0 && <b>{left > 0 ? 'Payday in ' + countdown(left)
            : left > -LEDGER_LAG ? 'Payday. Recording the final rate…' : 'Ready to settle'}</b>}
            <p>{new Date(Number(p.expiry)*1000).toLocaleString()}</p>
            <p>{result(p)}</p>
          </div>
          {p.status === 0 && left <= -LEDGER_LAG && <button className="primary" disabled={busy}
            onClick={() => transact(async w => 'Floor #' + p.id + ' paid $' + exact(await api.settle(w,p.id)) + '.')}>Settle</button>}
        </article>
      })}
    {start > 0 && <button onClick={() => setStart(start-20)}>Newer floors</button>}
    {policies.length === 20 && <button onClick={() => setStart(start+20)}>Older floors</button>}
  </section>
}
