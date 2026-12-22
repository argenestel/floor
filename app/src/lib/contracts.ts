import {
  Account, Address, BASE_FEE, Contract, Networks, StrKey, TransactionBuilder,
  nativeToScVal, rpc, scValToNative, xdr,
} from '@stellar/stellar-sdk'
import deployments from '../deployments.json'
import type { Wallet } from './wallet'

export type Mode = 'live' | 'replay'
export type Quote = { price: bigint; spot_rate: bigint; premium: bigint; max_payout: bigint }
export type Policy = {
  id: bigint; beneficiary: string; refund_to: string; currency: string; amount: bigint
  floor_rate: bigint; premium: bigint; max_payout: bigint; bought_at: bigint
  expiry: bigint; status: 0 | 1 | 2; payout: bigint
}
export type Vault = { assets: bigint; locked: bigint; shares: bigint; paused: boolean; policies: bigint }
export type Position = { shares: bigint; withdrawable: bigint; best_case: bigint }
export type Terms = { currency: string; amount: bigint; floor: bigint; expiry: number }

const errors = [
  '', 'This vault needs a configuration update.', 'Enter a positive amount.',
  'Choose a currency supported by this vault.', 'The rate moved. Choose a floor between 90% and 100% of the latest rate.',
  'Choose a new payday.', 'Sales reopen Sunday at 22:00 UTC.',
  'The rate is out of date. Wait for the next update.', 'No rate is available yet. Try again shortly.',
  'The fee rose. Review the new price and try again.', 'The vault is full. Try a smaller paycheck.',
  'New sales are paused.', 'This floor could not be found.', 'This floor is already closed.',
  'Wait until payday to settle.', 'There’s still time to record the rate. Try settling again.',
  'The vault price changed. Review it and try again.', 'You don’t have enough shares.',
]

/** The rate or fee moved, and nothing was bought. Asking again at the new price can work. */
export const isPriceChange = (error: unknown) => [errors[4], errors[9]].includes(message(error))

export function message(error: unknown) {
  const reason = error instanceof Error ? error.message : String(error)
  if (/failed to fetch|network ?error|load failed/i.test(reason))
    return 'Couldn’t reach the Stellar test network. Check your connection and try again.'
  const code = reason.match(/Contract,\s*#?(\d+)/i)?.[1]
  return code && errors[+code] || (reason.length < 150 && error instanceof Error
    ? reason : 'The testnet request failed. Check the account and try again.')
}

export const server = new rpc.Server('https://soroban-testnet.stellar.org')
export const networkPassphrase = Networks.TESTNET
export const validAccount = (address: string) => StrKey.isValidEd25519PublicKey(address)
const address = (value: string) => new Address(value).toScVal()
const symbol = (value: string) => xdr.ScVal.scvSymbol(value)
const i128 = (value: bigint) => nativeToScVal(value, {type: 'i128'})
const u64 = (value: bigint) => nativeToScVal(value, {type: 'u64'})
const querySource = StrKey.encodeEd25519PublicKey(new Uint8Array(32))

async function simulate(id: string, method: string, args: xdr.ScVal[], owner?: string) {
  const source = owner ? await server.getAccount(owner) : new Account(querySource, '0')
  const tx = new TransactionBuilder(source, {fee: BASE_FEE, networkPassphrase})
    .addOperation(new Contract(id).call(method, ...args)).setTimeout(90).build()
  const sim = await server.simulateTransaction(tx)
  if (rpc.Api.isSimulationError(sim)) throw new Error(message(sim.error))
  if (rpc.Api.isSimulationRestore(sim)) throw new Error('Contract data needs to be restored on testnet.')
  if (!sim.result) throw new Error('The contract returned no result.')
  return {tx, sim, value: sim.result.retval}
}

async function read<T>(id: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  const {value} = await simulate(id, method, args)
  return scValToNative(value)
}

async function send<T>(wallet: Wallet, id: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  // If someone else's transaction lands first, ours can name the wrong ledger entries and fail.
  // A failed transaction changes nothing, so build it again from the new state.
  const result = await attempt<T>(wallet, id, method, args) ?? await attempt<T>(wallet, id, method, args)
  if (!result) throw new Error('The transaction failed on testnet, and nothing was charged except the network fee. Try again.')
  return result.value
}

/** Signs and submits once. Returns undefined if the ledger rejected it. */
async function attempt<T>(wallet: Wallet, id: string, method: string, args: xdr.ScVal[]): Promise<{value: T} | undefined> {
  const {tx, sim} = await simulate(id, method, args, wallet.address)
  const signed = await wallet.sign(rpc.assembleTransaction(tx, sim).build())
  const sent = await server.sendTransaction(signed)
  if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER')
    throw new Error('Testnet rejected the transaction. Check your balance and try again.')
  const result = await server.pollTransaction(sent.hash)
  if (result.status === 'NOT_FOUND')
    throw new Error('Confirmation pending. Check Stellar Expert before trying again. ' + sent.hash)
  if (result.status !== 'SUCCESS') return
  return {value: result.returnValue && scValToNative(result.returnValue)}
}

export const faucet = (wallet: Wallet) => send<void>(wallet, deployments.token, 'faucet', address(wallet.address))
export const balance = (owner: string) => read<bigint>(deployments.token, 'balance', address(owner))

function args(t: Terms) {
  return [symbol(t.currency), i128(t.amount), i128(t.floor), u64(BigInt(t.expiry))]
}

export function contracts(mode: Mode) {
  const {vault, oracle} = deployments[mode]
  return {
    async price(currency: string) {
      const asset = xdr.ScVal.scvVec([symbol('Other'), symbol(currency)])
      const data = await read<{price: bigint} | null>(oracle, 'lastprice', asset)
      if (!data?.price) throw new Error(errors[8])
      return data.price
    },
    quote: (terms: Terms) => read<Quote>(vault, 'quote', ...args(terms)),
    purchase: (w: Wallet, terms: Terms, highestFee: bigint, worker?: string) =>
      send<bigint>(w, vault, worker ? 'pay' : 'buy', address(w.address),
        address(worker ?? w.address), ...args(terms), i128(highestFee)),
    policies: (owner: string, start: number) => read<Policy[]>(vault, 'policies_of',
      address(owner), xdr.ScVal.scvU32(start), xdr.ScVal.scvU32(20)),
    settle: (w: Wallet, id: bigint) => send<bigint>(w, vault, 'settle', u64(id)),
    vault: () => read<Vault>(vault, 'vault'),
    position: (owner: string) => read<Position>(vault, 'position', address(owner)),
    deposit: (w: Wallet, amount: bigint, minimum: bigint) =>
      send<bigint>(w, vault, 'deposit', address(w.address), i128(amount), i128(minimum)),
    withdraw: (w: Wallet, shares: bigint, minimum: bigint) =>
      send<bigint>(w, vault, 'withdraw', address(w.address), i128(shares), i128(minimum)),
  }
}
