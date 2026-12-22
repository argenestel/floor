import { Keypair, TransactionBuilder, type Transaction, type FeeBumpTransaction } from '@stellar/stellar-sdk'
import deployments from '../deployments.json'
import { faucet, networkPassphrase, server } from './contracts'

export type Wallet = {
  address: string
  demo: boolean
  sign(tx: Transaction): Promise<Transaction | FeeBumpTransaction>
  disconnect?(): Promise<void>
}

const key = 'floor.testnet.demo'
const signedIn = key + '.signedin'

function demoWallet(pair: Keypair): Wallet {
  return {
    address: pair.publicKey(), demo: true,
    async sign(tx) { tx.sign(pair); return tx },
    async disconnect() { localStorage.removeItem(signedIn) },
  }
}

/** The demo account from the last visit, unless the visitor signed out. */
export function restoreDemo() {
  const saved = localStorage.getItem(key)
  return saved && localStorage.getItem(signedIn) ? demoWallet(Keypair.fromSecret(saved)) : undefined
}

export async function demoAccount(): Promise<Wallet> {
  const saved = localStorage.getItem(key)
  const pair = saved ? Keypair.fromSecret(saved) : Keypair.random()
  const address = pair.publicKey()
  localStorage.setItem(key, pair.secret())
  const wallet = demoWallet(pair)
  if (saved) {
    try { await server.getAccount(address) }
    catch { await server.requestAirdrop(address) }
  } else await server.requestAirdrop(address)
  const funded = key + '.' + deployments.token
  if (deployments.token && localStorage.getItem(funded) !== address) {
    await faucet(wallet)
    localStorage.setItem(funded, address)
  }
  localStorage.setItem(signedIn, '1')
  return wallet
}

/** Somewhere to send a test paycheck when you don't know anyone's address. */
export const sampleWorker = () => Keypair.random().publicKey()

async function loadKit() {
  const [{StellarWalletsKit, Networks}, {VarialModule}, {xBullModule}] = await Promise.all([
    import('@creit.tech/stellar-wallets-kit'),
    import('@creit.tech/stellar-wallets-kit/modules/varial'),
    import('@creit.tech/stellar-wallets-kit/modules/xbull'),
  ])
  StellarWalletsKit.init({network: Networks.TESTNET, modules: [new VarialModule(), new xBullModule()]})
  return StellarWalletsKit
}

let kit: ReturnType<typeof loadKit> | undefined
export async function connect(): Promise<Wallet> {
  const api = await (kit ??= loadKit())
  const {address} = await api.authModal()
  return {
    address, demo: false,
    disconnect: () => api.disconnect(),
    async sign(tx) {
      const {signedTxXdr} = await api.signTransaction(tx.toXDR(), {address, networkPassphrase})
      return TransactionBuilder.fromXDR(signedTxXdr, networkPassphrase)
    },
  }
}
