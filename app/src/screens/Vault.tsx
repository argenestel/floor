import { useState } from 'react'
import { contracts } from '../lib/contracts'
import { exact, parse, usd } from '../lib/format'
import { useRead, type Session } from '../lib/session'

export function Vault({session}: {session: Session}) {
  const {wallet, mode, ready, busy, revision, transact} = session
  const [deposit, setDeposit] = useState('')
  const [withdraw, setWithdraw] = useState('')
  const api = contracts(mode)
  const key = [mode,revision,wallet?.address].join()
  const vault = useRead(ready && key, api.vault)
  const position = useRead(ready && !!wallet && key, () => api.position(wallet!.address))
  const amount = parse(deposit)
  const shares = parse(withdraw)
  const pool = vault.data
  const owner = position.data
  const received = pool?.shares && pool.assets ? amount * pool.shares / pool.assets : amount
  const returned = pool?.shares ? shares * (pool.assets - pool.locked) / pool.shares : 0n
  return <div className="slip">
    <section className="visual">
      <h2>Where payouts come from</h2>
      <p>Depositors collect fees and pay workers when the dollar falls. You can lose money.
        New shares are priced as if no open floor will pay out. Withdrawals are priced as if every
        open floor pays its maximum. Withdrawing early can lock in a loss.</p>
      <div className="figures">
        <div>Total assets<strong>{pool ? usd(pool.assets) : '—'}</strong></div>
        <div>Locked for payouts<strong>{pool ? usd(pool.locked) : '—'}</strong></div>
      </div>
      {owner ? <div>
        <p>Your shares <b>{exact(owner.shares)}</b></p>
        <p>Available now <b>{usd(owner.withdrawable)}</b></p>
        <p>If no open floor pays out <b>{usd(owner.best_case)}</b></p>
      </div> : <p>{vault.error || position.error || (!ready ? 'Vault data will appear after deployment.'
        : !wallet ? 'Connect a wallet to see your shares.' : 'Loading shares…')}</p>}
    </section>
    <section className="controls" aria-label="Manage shares">
      <label>Deposit in test dollars
        <span className="field">$<input inputMode="decimal" placeholder="0.00" value={deposit}
          onChange={e => setDeposit(e.target.value)}/></span>
      </label>
      {!!pool && amount > 0n && <small>At least {exact(received)} shares at this price.</small>}
      <button className="primary" disabled={busy || !pool || received <= 0n}
        onClick={() => transact(async w => {
          const result = await api.deposit(w,amount,received)
          setDeposit('')
          return 'Received ' + exact(result) + ' shares.'
        })}>Deposit</button>
      <label>Shares to withdraw
        <span className="field"><input inputMode="decimal" placeholder="0.00" value={withdraw}
          onChange={e => setWithdraw(e.target.value)}/>
          <button disabled={!owner} onClick={() => owner && setWithdraw(exact(owner.shares))}>All</button>
        </span>
      </label>
      {owner && shares > 0n && <small>{shares > owner.shares ? 'Enter fewer shares.' :
        'At least $' + exact(returned) + ' at this price.'}</small>}
      <button className="primary" disabled={busy || !owner || shares > owner.shares || returned <= 0n}
        onClick={() => transact(async w => {
          const result = await api.withdraw(w,shares,returned)
          setWithdraw('')
          return 'Withdrew $' + exact(result) + '.'
        })}>Withdraw</button>
    </section>
  </div>
}
