import { expect, test } from 'vitest'
import { compact, parse } from './format'

test('reads amounts the way people type them', () => {
  for (const text of ['1000', '1,000', '$1,000', ' $ 1000.00 ', '1.000', '1.000,00', '1000,0']) expect(parse(text)).toBe(10_000_000_000n)
  expect(parse('1,000,000.5')).toBe(10_000_005_000_000n)
  expect(parse('1.234.567,89')).toBe(12_345_678_900_000n)
  expect(parse('19.8626798')).toBe(198_626_798n)
  expect(parse('0.125')).toBe(1_250_000n)
  for (const text of ['', 'abc', '1,00,0', '0.00.0', '-5', '1.2.3']) expect(parse(text)).toBe(0n)
})

test('shortens long amounts', () => {
  expect(compact(54_460_000_000n)).toBe('5,446')
  expect(compact(11_523_600_000_000n)).toBe('1.152M')
})
