import { decimal } from './format'
import { UNIT } from './math'

type Currency = { name: string; plural: string; flag: string; sample: bigint }

// `sample` is a rate to show until the oracle answers.
export const currencies: Record<string, Currency> = {
  BRL: {name: 'Brazilian real', plural: 'reais', flag: '🇧🇷', sample: 55000000n},
  MXN: {name: 'Mexican peso', plural: 'pesos', flag: '🇲🇽', sample: 190000000n},
  EUR: {name: 'Euro', plural: 'euros', flag: '🇪🇺', sample: 9200000n},
  ARS: {name: 'Argentine peso', plural: 'pesos', flag: '🇦🇷', sample: 12000000000n},
}

export const plural = (currency: string) => currencies[currency]?.plural ?? currency

/** A rate in local money per dollar, precise enough to multiply by a paycheck and get the total shown. */
export const formatRate = (rate: bigint) => decimal(rate, rate < 100n * UNIT ? 3 : 2, true)
