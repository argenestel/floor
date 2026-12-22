import { Vault } from './screens/Vault'
import { Floors } from './screens/Floors'
import { useEffect, useState } from 'react'
import deployments from './deployments.json'
import { balance, message, type Mode } from './lib/contracts'
import { connect, demoAccount, type Wallet } from './lib/wallet'
import { useRead, type Session } from './lib/session'
import { usd } from './lib/format'
import { Protect } from './screens/Protect'

const pages = {protect: 'Protect', pay: 'Pay someone', floors: 'My floors', vault: 'Vault'}
export function App() {
  const [hash, navigate] = useState(location.hash)
  const [mode, setMode] = useState<Mode>('live')
  const [currency, setCurrency] = useState('BRL')
  const [wallet, setWallet] = useState<Wallet>()
  const [revision, refresh] = useState(0)
  const [busy, pending] = useState(false)
  const [notice, notify] = useState('')
  const ready = Boolean(deployments.token && deployments[mode].vault && deployments[mode].oracle)
  const funds = useRead(Boolean(wallet && deployments.token) && wallet?.address + ':' + revision,
    () => balance(wallet!.address))

  useEffect(() => {
    const change = () => {
      const hash = location.hash
      navigate(hash)
      notify('')
      if (hash.startsWith('#/pay?')) {
        const code = new URLSearchParams(hash.split('?')[1]).get('currency')
        if (code && deployments.live.currencies.includes(code)) {
          setCurrency(code)
          if (!deployments.replay.currencies.includes(code)) setMode('live')
        }
      }
    }
    change()
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  const path = hash.slice(2).split('?')[0]
  const page = Object.hasOwn(pages, path) ? path as keyof typeof pages : 'protect'
  async function run(action: () => Promise<string>) {
    pending(true)
    notify('Waiting for testnet…')
    try { notify(await action()) }
    catch (e) { notify(message(e)) }
    finally { pending(false); refresh(n => n + 1) }
  }
  const session: Session = {
    mode, wallet, revision, busy, ready,
    transact: action => run(async () => {
      const account = wallet ?? await connect()
      setWallet(account)
      return action(account)
    }),
  }

  return <div className="app" data-currency={currency}>
    <header>
      <a className="logo" href="#/protect" aria-label="Floor home">
        <svg viewBox="0 0 38 36" width="38" aria-hidden="true">
          <path fill="currentColor" d="M0 11 9 1h29l-9 10zm0 12 9-10h22l-9 10zm0 12 9-10h15L15 35z"/>
        </svg>Floor
      </a>
      <nav>{Object.entries(pages).map(([key,title]) =>
        <a key={key} href={'#/' + key} aria-current={page === key ? 'page' : undefined}>{title}</a>)}</nav>
      <div className="wallet">
        {wallet ? <>
          <span title={wallet.address}>{wallet.demo && 'Demo '}{wallet.address.slice(0,4)}…{wallet.address.slice(-4)}
            {funds.data != null && ' · ' + usd(funds.data) + ' tUSD'}</span>
          <button disabled={busy} onClick={() => run(async () => {
            await wallet.disconnect?.(); setWallet(undefined); return ''
          })}>Disconnect</button>
        </> : <>
          <button className="demo" disabled={busy} onClick={() => run(async () => {
            setWallet(await demoAccount()); return 'Throwaway account saved on this device. No real money.'
          })}>Try with a demo account</button>
          <button disabled={busy} onClick={() => run(async () => {
            setWallet(await connect()); return ''
          })}>Connect wallet</button>
        </>}
      </div>
    </header>
    <main>
      <div className="heading">
        <h1>{page === 'protect' ? 'What’s my paycheck worth?' : page === 'pay' ? 'Send a paycheck with a floor' : pages[page]}</h1>
        <div className="switch" aria-label="Rates" role="group">
          {(['live','replay'] as const).map(m => <button key={m} aria-pressed={mode === m}
            disabled={busy} onClick={() => {
              setMode(m); notify('')
              if (!deployments[m].currencies.includes(currency)) setCurrency('BRL')
            }}>{m === 'live' ? 'Live rates' : '2025 replay'}</button>)}
        </div>
      </div>
      {mode === 'replay' && <p className="banner">Real 2025 rates, one trading day every 10 seconds, looping. {!deployments.replay.oracle && 'Replay is not deployed yet. Using a sample rate.'}</p>}
      <div role="status">{(notice || funds.error) && <p className="banner">{notice || funds.error}</p>}</div>
      {page === 'vault' ? <Vault key={mode} session={session}/> : page === 'floors' ? <Floors key={mode+wallet?.address} session={session}/> :
      <Protect key={mode+hash} prefill={page === 'pay' ? new URLSearchParams(hash.split('?')[1]) : undefined} session={session} currency={currency} setCurrency={setCurrency}/>}
      <footer>
        <span>Stellar testnet. {ready || page === 'protect' || page === 'pay' ? 'Test dollars only.' : 'Contracts are not deployed yet.'}</span>
        <span>Demo accounts are throwaway accounts. No real money.</span>
      </footer>
    </main>
  </div>
}
