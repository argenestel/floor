// Buys and settles a floor on testnet through the real app, with a throwaway demo account.
// Tests the local build, or a deployed site if BASE is set.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from '@playwright/test'
import { preview } from 'vite'

const shots = process.env.SHOTS
if (shots) mkdirSync(shots, {recursive: true})
const server = process.env.BASE ? undefined : await preview({preview: {host: '127.0.0.1', port: 0}})
const browser = await chromium.launch({executablePath: process.env.CHROMIUM})
try {
  const page = await browser.newPage({viewport: {width: 1440, height: 1000}})
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const shot = name => shots && page.screenshot({path: `${shots}/${name}.png`, fullPage: true})
  const status = page.getByRole('status')

  await page.goto(process.env.BASE ?? server.resolvedUrls.local[0])
  await page.locator('.summary').getByText(/^Fee/).waitFor({timeout: 20_000})
  await shot('live')
  await page.getByRole('button', {name: 'Try with a demo account'}).click()
  await page.getByText(/5,000\.00 tUSD/).waitFor({timeout: 60_000})

  await page.getByRole('button', {name: '2025 replay'}).click()
  await page.getByRole('button', {name: '10 days'}).click()
  const buy = page.getByRole('button', {name: /^Protect my paycheck for/})
  // A new replay price every 10 seconds can void an order, so allow a few tries.
  for (let attempt = 0; ; attempt++) {
    await page.locator('.summary').getByText(/^Fee/).waitFor({timeout: 20_000})
    await buy.click({timeout: 20_000})
    await status.getByText(/purchased|moved|rose|failed|payday/).waitFor({timeout: 60_000})
    const text = await status.innerText()
    if (/purchased/.test(text)) break
    console.log('Retrying:', text)
    assert(attempt < 3, text)
  }
  await shot('bought')
  await page.getByRole('link', {name: 'My floors'}).click()
  await page.getByText(/Payday in/).waitFor({timeout: 20_000})
  await shot('waiting')
  await page.getByRole('button', {name: 'Settle'}).click({timeout: 150_000})
  await status.getByText(/Waiting for testnet/).waitFor({state: 'hidden', timeout: 60_000})
  const outcome = await status.innerText()
  console.log(outcome)
  assert.match(outcome, /paid \$/)
  await page.locator('article').getByText(/^Paid \$/).waitFor({timeout: 20_000})
  await shot('settled')

  await page.getByRole('link', {name: 'Vault', exact: true}).click()
  await page.waitForTimeout(3_000)
  await shot('vault')
  await page.getByRole('link', {name: 'Pay someone'}).click()
  await page.waitForTimeout(2_000)
  await shot('pay')
  assert.deepEqual(errors, [])
  console.log('Bought and settled a floor through the app.')
} finally {
  await browser.close()
  await server?.close()
}
