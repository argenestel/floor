import { expect, test, vi } from 'vitest'
import { nativeToScVal } from '@stellar/stellar-sdk'
import { contracts, message, server } from './contracts'
import config from '../deployments.json'

test('maps simulation errors to guidance', () => {
  expect(message('Error(Contract, #9)')).toContain('fee rose')
  expect(message(new Error('Error(Contract, #17)'))).toContain('shares')
})

test('encodes an oracle request and reads a 14 decimal price', async () => {
  const simulate = vi.spyOn(server, 'simulateTransaction').mockResolvedValue({
    result: {retval: nativeToScVal({price: 12345678912345n})},
  } as Awaited<ReturnType<typeof server.simulateTransaction>>)
  try {
    expect(await contracts('live').price(config.live.currencies[0])).toBe(12345678912345n)
    expect(simulate.mock.calls[0][0].toXDR()).toBeTruthy()
  } finally {
    simulate.mockRestore()
  }
})
