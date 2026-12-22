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
  await page.locator('.stairs').waitFor()
  await page.evaluate(() => document.fonts.ready)
  const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
  for (const currency of ['ARS','EUR','MXN','BRL']) {
    await page.selectOption('select', currency)
    await fits()
  }
  await page.getByRole('button',{name:'If the dollar falls 15%'}).click()
  await page.getByText('the most it can').waitFor()
  const slider = page.getByRole('slider', {name:'My floor'})
  const floor = async () => Number((await slider.getAttribute('aria-valuetext')).split(' ')[0])
  const start = await floor()
  await slider.press('ArrowRight')
  assert(await floor() > start)
  const box = await slider.boundingBox()
  await page.touchscreen.tap(box.x + 12, box.y + box.height / 2)
  assert(await floor() < start)
  await page.getByRole('button',{name:'Fast demo'}).click()
  await page.getByText('20 days').click()
  // What people type survives a change of rates, and Brazilian number formats work.
  await page.getByLabel('My paycheck').fill('2.500,00')
  await page.getByRole('button',{name:'Live rates'}).click()
  assert.equal(await page.getByLabel('My paycheck').inputValue(),'2.500,00')
  await page.getByText('$250 here').waitFor()
  await page.goto(base+'#/pay?worker=G123&amount=1234&currency=EUR')
  await page.getByText('Worker’s Stellar address').waitFor()
  assert.equal(await page.getByPlaceholder('G…').inputValue(),'G123')
  assert.equal(await page.getByLabel('Paycheck',{exact:true}).inputValue(),'1234')
  assert.equal(await page.locator('select').inputValue(),'EUR')
  await fits()
  for (const [route, title] of [['My floors','My floors'],['Vault','Fund the payouts']]) {
    await page.getByRole('link',{name:route}).click()
    await page.getByRole('heading',{name:title,exact:true}).waitFor()
    await fits()
  }
  await page.getByText('Use my Stellar wallet').click()
  await page.getByText('xBull',{exact:true}).first().waitFor({timeout:5000})
  assert.deepEqual(errors,[])
  console.log('Mobile layout, offline simulation, touch, keyboard, pay link, routes and wallet picker passed.')
} finally {
  await browser.close()
  await server.close()
}
