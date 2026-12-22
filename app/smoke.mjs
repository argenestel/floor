import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { preview } from 'vite'

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const base = server.resolvedUrls.local[0]
const browser = await chromium.launch({executablePath: process.env.CHROMIUM})
try {
  const page = await browser.newPage({viewport: {width: 360, height: 800}, hasTouch: true})
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('https://soroban-testnet.stellar.org/**', route => route.abort())
  await page.goto(base)
  await page.locator('.plot').waitFor()
  await page.evaluate(() => document.fonts.ready)
  const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
  for (const currency of ['ARS','EUR','MXN','BRL']) {
    await page.selectOption('select', currency)
    await fits()
  }
  const touch = await page.context().newCDPSession(page)
  for (const label of ['Payday rate','Floor rate']) {
    const slider = page.getByRole('slider', {name:label})
    const value = async () => Number(await slider.getAttribute('aria-valuenow'))
    const start = await value()
    await slider.press('ArrowRight')
    assert(await value() > start)
    const box = await slider.boundingBox()
    const drag = (type, dx) => touch.send('Input.dispatchTouchEvent', {type,
      touchPoints: dx == null ? [] : [{x:box.x+22+dx,y:box.y+22}]})
    await drag('touchStart',0)
    await drag('touchMove',-20)
    await drag('touchEnd')
    assert(await value() < start)
  }
  await page.getByText('2025 replay').click()
  await page.getByText('20 days').click()
  await page.goto(base+'#/pay?worker=G123&amount=1234&currency=EUR')
  await page.getByText('Worker’s Stellar address').waitFor()
  assert.equal(await page.getByPlaceholder('G…').inputValue(),'G123')
  assert.equal(await page.getByLabel('Paycheck in USD').inputValue(),'1234')
  assert.equal(await page.locator('select').inputValue(),'EUR')
  await fits()
  for (const route of ['My floors','Vault']) {
    await page.getByRole('link',{name:route}).click()
    await page.getByRole('heading',{name:route,exact:true}).waitFor()
    await fits()
  }
  await page.getByText('Connect wallet').click()
  await page.getByText('xBull',{exact:true}).first().waitFor({timeout:5000})
  assert.deepEqual(errors,[])
  console.log('Mobile layout, offline simulation, touch, keyboard, pay link, routes and wallet picker passed.')
} finally {
  await browser.close()
  await server.close()
}
