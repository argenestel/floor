import type { Session } from '../lib/session'

/** Shown wherever an action needs an account. The demo account is the quickest way in. */
export function Connect({session}: {session: Session}) {
  return <div className="connect">
    <button className="primary" disabled={session.busy} onClick={session.useDemo}>Try with a demo account</button>
    <button className="secondary" disabled={session.busy} onClick={session.useWallet}>Connect my wallet</button>
    <p className="note">The demo account comes with 5,000 test dollars. It’s free, with nothing to install.</p>
  </div>
}
