import { UNIT } from './math'

export function parse(text: string) {
  if (!/^\d{1,22}(\.\d{0,7})?$/.test(text)) return 0n
  const [whole, fraction = ''] = text.split('.')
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
export const local = (currency: string, value: bigint) =>
  ({BRL: 'R$', MXN: 'MX$', ARS: 'AR$', EUR: '€'}[currency] ?? currency) + decimal(value, 2, true)
