import { useEffect, useState } from 'react'
import type { Wallet } from './wallet'
import { message, type Mode } from './contracts'

export type Session = {
  wallet?: Wallet
  mode: Mode
  /** Test dollars in the wallet, once known. */
  funds?: bigint
  ready: boolean
  revision: number
  busy: boolean
  useDemo: () => void
  useWallet: () => void
  transact: (action: (wallet: Wallet) => Promise<string>) => void
}

export function useRead<T>(key: string | false, load: () => Promise<T>, debounce = 0): {data?: T; error?: string} {
  const [state, set] = useState<{key: string; data?: T; error?: string}>()
  // Key includes every contract argument and refresh revision. Never show a prior quote.
  useEffect(() => {
    if (!key) return
    let active = true
    const timer = setTimeout(() => load().then(
      data => active && set({key, data}),
      e => active && set({key, error: message(e)}),
    ), debounce)
    return () => { active = false; clearTimeout(timer) }
  }, [key])
  return state && state.key === key ? state : {}
}
