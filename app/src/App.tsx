import { useEffect, useState } from 'react'
import deployments from './deployments.json'
import { balance, faucet, message, type Mode } from './lib/contracts'
import { usd } from './lib/format'
import { useRead, type Session } from './lib/session'
import { connect, demoAccount, restoreDemo, type Wallet } from './lib/wallet'
import { Floors } from './screens/Floors'
import { Protect, type Draft } from './screens/Protect'
import { Vault } from './screens/Vault'

const pages = {
  protect: {link: 'Protect', title: 'Protect your dollar paycheck from a falling dollar',
    intro: 'For people paid in dollars who spend in another currency. Pay a small fee today. If the dollar is below your floor on payday, Floor pays you the difference, up to 10% of the paycheck.'},
  pay: {link: 'Pay someone', title: 'Pay someone in dollars, with a floor',
    intro: 'The worker gets the money right away, minus the fee. If the dollar is below the floor on the date you choose, Floor pays them the difference.'},
  floors: {link: 'My floors', title: 'My floors', intro: 'Your protected paychecks, and how each one turned out.'},
  vault: {link: 'Vault', title: 'Fund the payouts',
    intro: 'The vault is the pool of money behind every floor. Depositors collect the fees and cover the payouts.'},
}
type Page = keyof typeof pages
const modes: Record<Mode, {label: string; about: string}> = {
  live: {label: 'Live rates', about: 'Paydays are 7 to 30 days away. Test dollars only.'},
  replay: {label: 'Fast demo', about: 'Real 2025 rates, sped up: a day every 10 seconds. Test dollars only.'},
}

// How far under the rate the floor starts, in percent. At 4% a 10-day demo floor almost never pays. At 1% about a third do.
const START_BELOW: Record<Mode, number> = {live: 4, replay: 1}

export function App() {
  const [hash, setHash] = useState(location.hash)
  const [mode, setMode] = useState<Mode>(() => localStorage.getItem('floor.mode') === 'replay' ? 'replay' : 'live')
  const [currency, setCurrency] = useState('BRL')
  // Kept here so that changing page or rates doesn't erase what someone typed.
  const [draft, setDraft] = useState<Draft>({paycheck: '1000', worker: '', below: START_BELOW[mode]})
  const [wallet, setWallet] = useState<Wallet | undefined>(restoreDemo)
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
      const link = new URLSearchParams(hash.split('?')[1])
      setDraft(d => ({...d, paycheck: link.get('amount') ?? d.paycheck, worker: link.get('worker') ?? d.worker}))
      const code = link.get('currency')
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
    if (next !== mode) setDraft(d => ({...d, below: START_BELOW[next]}))
    localStorage.setItem('floor.mode', next)
    if (!deployments[next].currencies.includes(currency)) setCurrency('BRL')
  }
  useEffect(() => { document.title = pages[page].title + ' | Floor' }, [page])
  // Success messages leave on their own. Errors stay until they've been read.
  useEffect(() => {
    if (!notice || notice.failed || busy) return
    const timer = setTimeout(() => setNotice(undefined), 8000)
    return () => clearTimeout(timer)
  }, [notice, busy])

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
    mode, wallet, revision, busy, ready, funds: funds.data,
    useDemo: () => run('Creating your demo account. This takes about 15 seconds.', async () => {
      switchMode('replay')
      setWallet(await demoAccount())
      return 'Your demo account is ready, with test dollars only.'
    }),
    useWallet: () => run('Waiting for your wallet…', async () => { setWallet(await connect()); return '' }),
    transact: action => run('Confirming on Stellar. This takes about 10 seconds.', () => action(wallet!)),
  }

  const intro = <div className="intro">
    <h1>{pages[page].title}</h1>
    <div>
    <p>{pages[page].intro}</p>
    <div className="mode">
      <div role="group" aria-label="Exchange rates">
        {(['live','replay'] as const).map(m => <button key={m} aria-pressed={mode === m} disabled={busy}
          onClick={() => switchMode(m)}>{modes[m].label}</button>)}
      </div>
      <p>{modes[mode].about}</p>
    </div>
    </div>
  </div>

  return <>
    <header>
      <a className="logo" href="#/protect" aria-label="Floor home">
        <svg viewBox="0 0 38 32" width="36" aria-hidden="true">
          <path fill="var(--blue)" d="M0 4h12v24H0zM12 14h12v14H12z"/><path fill="var(--red)" d="M12 14h26v8H12z"/>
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
        </> : <button className="primary" disabled={busy} onClick={session.useDemo}>Try the demo</button>}
      </div>
    </header>
    <main>
      {page === 'protect' || page === 'pay'
        ? <Protect key={mode + page} paying={page === 'pay'} {...{intro, session, draft, currency, setCurrency}}
            edit={change => setDraft(d => ({...d, ...change}))}/>
        : <><section className="sky">{intro}</section>
          <div className="page">{page === 'vault' ? <Vault key={mode} session={session}/>
            : <Floors key={mode + wallet?.address} session={session} switchMode={switchMode}/>}</div></>}
    </main>
    <footer>Floor runs on the Stellar test network with test dollars. No real money is involved. <a
      href="https://github.com/argenestel/floor">Source code</a></footer>
    <div role="status">{notice && <div className={'toast' + (notice.failed ? ' failed' : '')}>
      <p>{notice.text}</p>
      {!busy && <button className="link" onClick={() => setNotice(undefined)}>Dismiss</button>}
    </div>}</div>
  </>
}
