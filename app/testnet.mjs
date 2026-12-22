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
  const fee = page.getByText(/^Fee today/)
  const settled = async () => {
    await status.getByRole('button', {name: 'Dismiss'}).waitFor({timeout: 90_000})
    const text = await status.locator('p').innerText()
    console.log(Math.round(performance.now() / 1000) + 's', text)
    return text
  }
  await fee.waitFor({timeout: 20_000})
  await shot('live')
  await page.getByRole('button', {name: 'Try with a demo account'}).click()
  await page.getByText('$5,000.00').waitFor({timeout: 60_000})

  assert.equal(await page.getByRole('button', {name: 'Fast demo'}).getAttribute('aria-pressed'), 'true')
  // A new replay price every 10 seconds can void an order, so allow a few tries.
  for (let attempt = 0; ; attempt++) {
    await fee.waitFor({timeout: 20_000})
    await page.getByRole('button', {name: /^Protect my .+ for/}).click({timeout: 20_000})
    const text = await settled()
    if (/bought/.test(text)) break
    assert(attempt < 3, text)
  }
  await page.getByText(/Payday in/).waitFor({timeout: 20_000})
  await page.reload()
  await page.getByText(/Payday in/).waitFor({timeout: 20_000})
  await shot('waiting')

  await page.getByRole('link', {name: 'Vault', exact: true}).click()
  await page.getByLabel('Amount to deposit').fill('25')
  await page.getByRole('button', {name: 'Deposit'}).click({timeout: 20_000})
  assert.equal(await settled(), 'Deposited $25.00.')
  await page.getByLabel('Amount to withdraw').fill('5')
  await page.getByRole('button', {name: 'Withdraw'}).click({timeout: 20_000})
  assert.match(await settled(), /^Withdrew \$(4\.9\d|5\.0\d)\.$/)
  await page.getByRole('button', {name: 'All'}).click({timeout: 20_000})
  await shot('vault')
  await page.getByRole('button', {name: 'Withdraw'}).click({timeout: 20_000})
  assert.match(await settled(), /^Withdrew \$/)

  await page.getByRole('link', {name: 'My floors'}).click()
  await page.getByRole('button', {name: 'Get my result'}).click({timeout: 150_000})
  const outcome = await settled()
  assert.match(outcome, /paid you|No payout/)
  await page.locator('.floors h2').getByText(/^Paid \$|^No payout/).waitFor({timeout: 20_000})
  await shot('settled')

  await page.getByRole('link', {name: 'Pay someone'}).click()
  await page.waitForTimeout(2_000)
  await page.getByRole('button', {name: 'Use a made-up address'}).click()
  await shot('pay')
  await page.getByRole('button', {name: /^Send/}).click({timeout: 20_000})
  assert.match(await settled(), /^Paycheck sent/)
  assert.deepEqual(errors, [])
  console.log('Bought and settled a floor, and moved money in and out of the vault, through the app.')
} finally {
  await browser.close()
  await server?.close()
}
