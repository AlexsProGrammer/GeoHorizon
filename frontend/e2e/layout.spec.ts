import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'
import { areaResult } from './fixtures'
import { DATASET, mockServer } from './mockServer'

const AREA = `/#m=area&a=47.95,12.55;47.95,12.60;47.98,12.60&d=${DATASET}`
const POINT = `/#m=point&p=47.96,12.57&d=${DATASET}`

let errors: string[]

test.beforeEach(async ({ page }) => {
  errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await mockServer(page)
})

test.afterEach(() => expect(errors).toEqual([]))

const calculate = (page: Page) => page.getByRole('button', { name: 'Calculate' })

for (const [name, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['phone', { width: 390, height: 844 }],
] as const) {
  test(`Calculate needs no scrolling on ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto(POINT)
    await expect(calculate(page)).toBeInViewport({ ratio: 1 })
    await page.locator('summary', { hasText: 'Advanced' }).click()
    await expect(page.getByText('Default tree height')).toBeAttached()
    await expect(calculate(page)).toBeInViewport({ ratio: 1 })
  })
}

async function search(page: Page, warnings: object[] = []) {
  await page.route('**/api/viewshed/area-search', (route) =>
    route.fulfill({ json: { task_id: 'area', warnings } }),
  )
  await page.route('**/api/viewshed/result/area', (route) =>
    route.fulfill({ json: { ...areaResult, meta: { ...areaResult.meta, warnings } } }),
  )
  let progress: WebSocketRoute | undefined
  await page.routeWebSocket('**/api/ws/progress/area', (socket) => void (progress = socket))
  await page.goto(AREA)
  return async () => {
    progress = undefined
    await calculate(page).click()
    await expect.poll(() => progress).toBeTruthy()
    progress!.send(
      JSON.stringify({ id: 'area', state: 'SUCCESS', progress: 100, step: 'Complete', error: null }),
    )
  }
}

test('“Complete” disappears by itself', async ({ page }) => {
  const run = await search(page)
  await run()
  await expect(page.getByText('Complete')).toBeVisible()
  await expect(page.getByText('Complete')).toBeHidden({ timeout: 6000 })
  await expect(page.getByRole('button', { name: 'Spot 1', exact: true })).toBeVisible()
})

test('a closed data note stays closed for the same code', async ({ page }) => {
  const warning = {
    code: 'HORIZON_DATA_LIMITED', message: 'Elevation data ends.', params: { min_checked_km: 9 },
  }
  const run = await search(page, [warning])
  await run()
  const text = page.getByText(/^Checked only 9 km\./)
  await expect(text).toBeVisible()
  await page.getByRole('button', { name: 'Close data notes' }).click()
  await run()
  await expect(page.getByRole('button', { name: 'Data notes (1)' })).toBeVisible()
  await expect(text).toBeHidden()
})

test('typed coordinates set the position, and a reset can be undone', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.maplibregl-ctrl-scale')).toBeVisible() // the map is ready
  await page.getByRole('textbox', { name: 'Search for a place or coordinates' }).fill(`47°57'36"N 12°35'24"E`)
  await page.keyboard.press('Enter')
  const position = page.getByText('47.96000, 12.59000')
  await expect(position).toBeVisible()
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  await expect(position).toBeHidden()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(position).toBeVisible()
})

test('a long press sets the position on a phone', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  await mockServer(page)
  await page.goto('/')
  await expect(page.locator('.maplibregl-ctrl-scale')).toBeVisible()
  const box = (await page.locator('.maplibregl-canvas').boundingBox())!
  const touch = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const session = await context.newCDPSession(page)
  await expect(async () => {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] })
    await page.waitForTimeout(700)
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(page.getByRole('region', { name: 'Panel' }).getByText(/12\.\d{5}/))
      .toBeVisible({ timeout: 500 })
  }).toPass()
  await context.close()
})
