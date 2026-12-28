import { expect, test, type Page } from '@playwright/test'
import { DATASET, mockServer } from './mockServer'

const FLIGHT_MS = 2000

let errors: string[]

test.beforeEach(async ({ page }) => {
  errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await mockServer(page)
})

test.afterEach(() => expect(errors).toEqual([]))

/** The colour that is on screen, relative to the middle of the map. */
async function colourAt(page: Page, dx: number, dy: number): Promise<number[]> {
  const box = (await page.locator('.maplibregl-canvas').boundingBox())!
  const clip = { x: box.x + box.width / 2 + dx, y: box.y + box.height / 2 + dy, width: 1, height: 1 }
  const image = (await page.screenshot({ clip })).toString('base64')
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
    const context = new OffscreenCanvas(1, 1).getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
  }, image)
}

test('a shared point link keeps the map alive', async ({ page }) => {
  await page.goto(`/#m=point&p=47.96,12.57&d=${DATASET}`)
  await expect(page.locator('.maplibregl-marker').first()).toBeVisible() // the map is ready
  await page.waitForTimeout(FLIGHT_MS)

  const size = page.viewportSize()!
  await page.setViewportSize({ width: size.width, height: size.height - 200 })
  await page.waitForTimeout(500)
})

test('a click sets the observer', async ({ page }) => {
  await page.goto('/')
  const canvas = page.locator('.maplibregl-canvas')
  // Clicks are only handled once the map has loaded.
  await expect(async () => {
    await canvas.click()
    await expect(page.locator('.maplibregl-marker').first()).toBeVisible({ timeout: 500 })
  }).toPass()
  await expect(page.getByText(/^47\.\d{5}, 12\.\d{5}$/)).toBeVisible()
})

test('an area link shows the polygon', async ({ page }) => {
  const corners = '47.95,12.55;47.95,12.60;47.98,12.60;47.98,12.55'
  await page.goto(`/#m=area&a=${corners}&d=${DATASET}`)
  await expect(page.getByText('Area set: adjust or click Search Area')).toBeVisible()
  // Inside the area, away from the direction cone: the green fill over the background.
  await expect(async () => {
    const [red, green] = await colourAt(page, 60, 60)
    expect(green - red).toBeGreaterThan(10)
  }).toPass()
})
