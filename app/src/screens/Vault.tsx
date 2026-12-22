import { useState } from 'react'
import { Connect } from '../components/Connect'
import { contracts } from '../lib/contracts'
import { exact, parse, usd } from '../lib/format'
import { assetsForShares, sharesForDeposit, sharesForWithdrawal } from '../lib/math'
import { useRead, type Session } from '../lib/session'

export function Vault({session}: {session: Session}) {
  const {wallet, mode, ready, busy, revision, transact} = session
  const [deposit, setDeposit] = useState('')
  const [withdraw, setWithdraw] = useState('')
  const api = contracts(mode)
  const key = [mode,revision,wallet?.address].join()
  const vault = useRead(ready && key, api.vault)
  const position = useRead(ready && !!wallet && key, () => api.position(wallet!.address))
  const pool = vault.data
  const owner = position.data
  const adding = parse(deposit)
  const taking = parse(withdraw)
  const tooMuch = !!owner && taking > owner.withdrawable
  const atRisk = owner ? owner.best_case - owner.withdrawable : 0n

  return <div className="columns">
    <section className="result">
      <dl className="stats">
        <div><dt>In the vault</dt><dd>{pool ? usd(pool.assets) : '…'}</dd></div>
        <div><dt>Set aside for open floors</dt><dd>{pool ? usd(pool.locked) : '…'}</dd></div>
        {wallet && <div><dt>Your money in the vault</dt><dd>{owner ? usd(owner.withdrawable) : '…'}</dd></div>}
      </dl>
      {atRisk > 0n && <p>You could get up to {usd(atRisk)} more if the open floors don’t pay out.</p>}
      {(vault.error || position.error) && <p className="problem">{vault.error || position.error}</p>}
      <h2>How you earn or lose</h2>
      <ul className="plain">
        <li>Every fee goes to the vault, so depositors share it.</li>
        <li>Every payout comes from the vault. If the dollar falls far enough, you lose money.</li>
        <li>You can withdraw at any time, but not the part set aside for open floors. If you leave
          before those floors close, you give up that part for good.</li>
      </ul>
    </section>
    <section className="panel" aria-label="Move money">
      {!wallet ? <><h2>Add money</h2><Connect session={session}/></> : <>
        <form onSubmit={e => {
          e.preventDefault()
          transact(async w => {
            await api.deposit(w, adding, sharesForDeposit(adding, pool!))
            setDeposit('')
            return 'Deposited ' + usd(adding) + '.'
          })
        }}>
          <label>Deposit
            <span className="field">$<input aria-label="Amount to deposit" inputMode="decimal" placeholder="0"
              value={deposit} onChange={e => setDeposit(e.target.value)}/></span>
          </label>
          <button className="primary" disabled={busy || !pool || !adding}>Deposit</button>
        </form>
        <form onSubmit={e => {
          e.preventDefault()
          transact(async w => {
            // Sending every share avoids leaving dust behind.
            const shares = taking === owner!.withdrawable ? owner!.shares : sharesForWithdrawal(taking, pool!)
            const got = await api.withdraw(w, shares, assetsForShares(shares, pool!))
            setWithdraw('')
            return 'Withdrew ' + usd(got) + '.'
          })
        }}>
          <label>Withdraw
            <span className="field">$<input aria-label="Amount to withdraw" inputMode="decimal" placeholder="0"
              value={withdraw} onChange={e => setWithdraw(e.target.value)}/>
              <button type="button" className="link" disabled={!owner?.withdrawable}
                onClick={() => setWithdraw(exact(owner!.withdrawable))}>All</button></span>
            {tooMuch && <span className="problem">You can withdraw up to {usd(owner!.withdrawable)}.</span>}
          </label>
          <button className="secondary" disabled={busy || !pool || !owner || !taking || tooMuch}>Withdraw</button>
        </form>
      </>}
    </section>
  </div>
}
