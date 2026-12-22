import { test, expect } from 'vitest'
import { expiry, reopens } from './time'

const friday = Date.parse('2026-12-25T21:00:00Z') / 1000
const sunday = friday + 49 * 3600
test('live closure includes Friday at 21 UTC and excludes Sunday at 22 UTC', () => {
  expect(reopens(friday - 1)).toBeNull()
  for (const t of [friday, friday + 86400, sunday - 1]) expect(reopens(t)).toBe(sunday)
  expect(reopens(sunday)).toBeNull()
})
test('align before checking weekends and leave aligned times alone', () => {
  expect(expiry(friday - 7 * 86400 - 1, 7, 300, false)).toBe(sunday)
  expect(expiry(sunday, 14, 300, false)).toBe(sunday + 14 * 86400)
  expect(expiry(sunday + 1, 14, 300, false)).toBe(sunday + 14 * 86400 + 300)
})
test('replay runs through weekends', () => {
  for (const d of [10, 20, 30]) expect(expiry(friday + 1, d, 10, true)).toBe(friday + 10 * d + 10)
})
