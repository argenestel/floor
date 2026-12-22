import { useEffect, useState } from 'react'
import deployments from './deployments.json'
import { balance, faucet, message, type Mode } from './lib/contracts'
import { usd } from './lib/format'
import { useRead, type Session } from './lib/session'
import { connect, demoAccount, type Wallet } from './lib/wallet'
import { Floors } from './screens/Floors'
import { Protect } from './screens/Protect'
import { Vault } from './screens/Vault'

const pages = {
  protect: {link: 'Protect', title: 'Protect your dollar paycheck from a falling dollar',
    intro: 'For people paid in dollars who spend in another currency. Pay a small fee today. If the dollar is below your floor on payday, Floor pays you the difference, up to 10% of the paycheck.'},
  pay: {link: 'Pay someone', title: 'Pay someone in dollars, with a floor',
    intro: 'The worker gets the money now. The fee comes out of the paycheck, and any payout on payday goes to them.'},
  floors: {link: 'My floors', title: 'My floors', intro: ''},
  vault: {link: 'Vault', title: 'Fund the payouts',
    intro: 'The vault is the pool of money behind every floor. Depositors collect the fees and cover the payouts.'},
}
type Page = keyof typeof pages
const modes: Record<Mode, {label: string; about: string}> = {
  live: {label: 'Live rates', about: 'Paydays are 7 to 30 days away. To see a result in minutes, use the fast demo. Test dollars only.'},
  replay: {label: 'Fast demo', about: 'Real 2025 rates, one trading day every 10 seconds. Paydays are minutes away. Test dollars only.'},
}

export function App() {
  const [hash, setHash] = useState(location.hash)
  const [mode, setMode] = useState<Mode>('live')
  const [currency, setCurrency] = useState('BRL')
  const [wallet, setWallet] = useState<Wallet>()
  const [revision, refresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{text: string; failed?: boolean}>()
  const ready = Boolean(deployments.token && deployments[mode].vault && deployments[mode].oracle)
  const funds = useRead(!!wallet && wallet.address + ':' + revision, () => balance(wallet!.address))

  useEffect(() => {
    const change = () => {
      const hash = location.hash
      setHash(hash)
      scrollTo(0, 0)
      if (!hash.startsWith('#/pay?')) return
      const code = new URLSearchParams(hash.split('?')[1]).get('currency')
      if (code && deployments.live.currencies.includes(code)) {
        setCurrency(code)
        if (!deployments.replay.currencies.includes(code)) setMode('live')
      }
    }
    change()
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  const path = hash.slice(2).split('?')[0]
  const page: Page = Object.hasOwn(pages, path) ? path as Page : 'protect'

  function switchMode(next: Mode) {
    setMode(next)
    if (!deployments[next].currencies.includes(currency)) setCurrency('BRL')
  }
  async function run(working: string, action: () => Promise<string>) {
    setBusy(true)
    setNotice({text: working})
    try {
      const text = await action()
      setNotice(text ? {text} : undefined)
    } catch (e) { setNotice({text: message(e), failed: true}) }
    finally { setBusy(false); refresh(n => n + 1) }
  }
  const session: Session = {
    mode, wallet, revision, busy, ready,
    useDemo: () => run('Creating your demo account. This takes about 15 seconds.', async () => {
      setWallet(await demoAccount())
      return 'Your demo account is ready. It’s saved in this browser and holds test dollars only.'
    }),
    useWallet: () => run('Waiting for your wallet…', async () => { setWallet(await connect()); return '' }),
    transact: action => run('Confirming on Stellar. This takes about 10 seconds.', () => action(wallet!)),
  }

  return <>
    <header>
      <a className="logo" href="#/protect" aria-label="Floor home">
        <svg viewBox="0 0 38 36" width="30" aria-hidden="true">
          <path fill="currentColor" d="M0 11 9 1h29l-9 10zm0 12 9-10h22l-9 10zm0 12 9-10h15L15 35z"/>
        </svg>Floor
      </a>
      <nav>{Object.entries(pages).map(([key, {link}]) =>
        <a key={key} href={'#/' + key} aria-current={page === key ? 'page' : undefined}
          onClick={() => !busy && setNotice(undefined)}>{link}</a>)}</nav>
      <div className="account">
        {wallet ? <>
          <span title={wallet.address}><b>{funds.data != null ? usd(funds.data) : '…'}</b> {wallet.demo ? 'Demo account'
            : wallet.address.slice(0,4) + '…' + wallet.address.slice(-4)}</span>
          {!wallet.demo && <button className="link" disabled={busy} onClick={() => session.transact(async w => {
            await faucet(w); return 'Added 5,000 test dollars.'
          })}>Get test dollars</button>}
          <button className="link" disabled={busy} onClick={() => run('Signing out…', async () => {
            await wallet.disconnect?.(); setWallet(undefined); return ''
          })}>Sign out</button>
        </> : <button className="primary" disabled={busy}
            onClick={() => { switchMode('replay'); session.useDemo() }}>Try the demo</button>}
      </div>
    </header>
    <main>
      <div className="intro">
        <h1>{pages[page].title}</h1>
        {pages[page].intro && <p>{pages[page].intro}</p>}
      </div>
      <div className="mode">
        <div role="group" aria-label="Exchange rates">
          {(['live','replay'] as const).map(m => <button key={m} aria-pressed={mode === m} disabled={busy}
            onClick={() => switchMode(m)}>{modes[m].label}</button>)}
        </div>
        <p>{modes[mode].about}</p>
      </div>
      {page === 'vault' ? <Vault key={mode} session={session}/>
        : page === 'floors' ? <Floors key={mode + wallet?.address} session={session}/>
        : <Protect key={mode + hash} session={session} currency={currency} setCurrency={setCurrency}
            prefill={page === 'pay' ? new URLSearchParams(hash.split('?')[1]) : undefined}/>}
    </main>
    <footer>Floor runs on the Stellar test network with test dollars. No real money is involved. <a
      href="https://github.com/argenestel/floor">Source code</a></footer>
    <div role="status" className={'toast' + (notice?.failed ? ' failed' : '')}>{notice && <>
      <p>{notice.text}</p>
      {!busy && <button className="link" onClick={() => setNotice(undefined)}>Dismiss</button>}
    </>}</div>
  </>
}
