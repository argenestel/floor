import type { Session } from '../lib/session'

/** Shown wherever an action needs an account. The demo account is the quickest way in. */
export function Connect({session}: {session: Session}) {
  return <div className="connect">
    <button className="primary" disabled={session.busy} onClick={session.useDemo}>Try with a demo account</button>
    <button className="secondary" disabled={session.busy} onClick={session.useWallet}>Use my Stellar wallet</button>
    <p className="note">The demo gives you 5,000 test dollars and sped-up rates, so you see a result in about two minutes. Nothing to install.</p>
  </div>
}
