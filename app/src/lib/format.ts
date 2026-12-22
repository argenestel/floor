import { UNIT } from './math'

/** Reads "1000", "$1,000.50" and "1.000,50", the Brazilian way. Anything unclear is 0. */
export function parse(input: string) {
  let text = input.trim().replace(/^\$\s*/, '')
  // Dots before groups of three, or a comma before cents, mean commas and dots are swapped.
  if (/^([1-9]\d{0,2}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(text)) text = text.replaceAll('.', '').replace(',', '.')
  if (!/^(\d{1,22}|\d{1,3}(,\d{3})+)(\.\d{0,7})?$/.test(text)) return 0n
  const [whole, fraction = ''] = text.replaceAll(',', '').split('.')
  return BigInt(whole) * UNIT + BigInt(fraction.padEnd(7, '0'))
}

export function decimal(value: bigint, digits = 2, group = false) {
  const multiple = 10n ** BigInt(7 - digits)
  const abs = ((value < 0n ? -value : value) + multiple / 2n) / multiple
  const power = 10n ** BigInt(digits)
  const whole = abs / power
  return (value < 0n ? '−' : '') + (group ? whole.toLocaleString('en-US') : String(whole)) +
    (digits ? '.' + String(abs % power).padStart(digits, '0') : '')
}

export const exact = (value: bigint) => decimal(value, 7).replace(/0{1,5}$/, '')
export const usd = (value: bigint) => '$' + decimal(value, 2, true)
/** For prose, where round amounts read better without cents. */
export const dollars = (value: bigint) => usd(value).replace(/\.00$/, '')

const symbols: Record<string, string> = {BRL: 'R$', MXN: 'MX$', ARS: 'AR$', EUR: '€'}
/** A short number for tight spaces, such as 5,446 or 1.152M. */
export const compact = (value: bigint, cents = false) => {
  const n = Number(value) / 1e7
  return n < 100_000 ? n.toLocaleString('en-US', {maximumFractionDigits: cents ? 2 : 0})
    : n.toLocaleString('en-US', {notation: 'compact', maximumSignificantDigits: 4})
}

/** Local money. Leave the cents out when they don't matter, and shorten 10 million or more. */
export const local = (currency: string, value: bigint, cents: boolean) =>
  (symbols[currency] ?? currency + ' ') +
    (value < 100_000_000_000_000n ? decimal(value, cents ? 2 : 0, true) : compact(value))
