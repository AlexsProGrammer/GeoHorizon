import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'
import type { HorizonEntry, PointView } from '../src/services/api'
import { areaResult } from './fixtures'
import { DATASET, mockServer, png } from './mockServer'

let errors: string[]

test.use({ timezoneId: 'Europe/Berlin' })

test.beforeEach(async ({ page }) => {
  errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await mockServer(page)
})

test.afterEach(() => expect(errors).toEqual([]))

// The map is drawn in software here, which is slow on a busy machine.
test.describe.configure({ timeout: 120_000 })

/** A forest of 6° all around the west, open elsewhere. */
const horizon: HorizonEntry[] = Array.from({ length: 720 }, (_, i) => {
  const forest = i >= 480 && i <= 660
  return {
    azimuth: i / 2, angle_deg: forest ? 6 : 0, blocker_km: forest ? 0.3 : 4,
    checked_km: 100, status: forest ? 'blocked' : 'open', kind: forest ? 2 : 1,
    farthest_km: 1.5, visible_km2: 0.002,
  }
})

const point: PointView = {
  type: 'PointView',
  observer: [12.57, 47.96],
  ground_m: 500,
  eye_m: 501.8,
  relief_m: 0,
  summary: {
    score: 1, known_fraction: 1, mean_horizon_deg: 0, worst_horizon_deg: 0, worst_azimuth: 250,
    checked_km: 100, view_distance_km: 1.5, largest_blocked_deg: 0, ground_m: 500, eye_m: 501.8,
  },
  horizon,
  samples: { type: 'FeatureCollection', features: [] },
  meta: {
    settings: {
      dataset: DATASET, azimuth: 270, fov: 40, target_altitude_deg: 2, horizon_km: 100,
      radius_km: 2, observer_height: 1.8, tree_height: 25, building_height: 15,
      lng: 12.57, lat: 47.96,
    },
    count: 0,
    display_spacing_m: 25,
    warnings: [],
    ground: {
      corners: [[12.5433, 47.978], [12.5967, 47.978], [12.5967, 47.942], [12.5433, 47.942]],
      metres_per_pixel: 62.5,
    },
  },
}

async function calculate(page: Page, id: 'point' | 'area', hash: string) {
  await page.route(`**/api/viewshed/${id === 'point' ? 'point' : 'area-search'}`, (route) =>
    route.fulfill({ json: { task_id: id, warnings: [] } }))
  await page.route(`**/api/viewshed/result/${id}`, (route) =>
    route.fulfill({ json: id === 'point' ? point : areaResult }))
  await page.route('**/api/viewshed/result/point/layers/ground', (route) =>
    route.fulfill({ contentType: 'image/png', body: png(64, [34, 197, 94]) }))
  let progress: WebSocketRoute | undefined
  await page.routeWebSocket(`**/api/ws/progress/${id}`, (socket) => void (progress = socket))
  await page.goto(hash)
  await page.getByRole('button', { name: 'Calculate' }).click()
  await expect.poll(() => progress).toBeTruthy()
  progress!.send(
    JSON.stringify({ id, state: 'SUCCESS', progress: 100, step: 'Complete', error: null }))
}

const direction = (page: Page) => page.getByRole('slider', { name: 'Direction' })

/** The brightness of the map near its right edge, outside the cone. */
async function mapBrightness(page: Page): Promise<number> {
  const box = (await page.locator('.maplibregl-canvas').boundingBox())!
  const clip = { x: box.x + box.width * 0.8, y: box.y + box.height / 2, width: 1, height: 1 }
  const image = (await page.screenshot({ clip })).toString('base64')
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
    const context = new OffscreenCanvas(1, 1).getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data
    return (r + g + b) / 3
  }, image)
}

/** The strongest green and blue on the screen. */
async function otherColours(page: Page): Promise<number> {
  const image = (await page.screenshot()).toString('base64')
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    const { data: pixels } = context.getImageData(0, 0, bitmap.width, bitmap.height)
    let worst = 0
    for (let i = 0; i < pixels.length; i += 4) {
      worst = Math.max(worst, pixels[i + 1], pixels[i + 2])
    }
    return worst
  }, image)
}

test('a sunset on a date turns the cone and says when the sun is gone', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await calculate(page, 'point', `/#m=point&p=47.96,12.57&d=${DATASET}&r=2`)
  await expect(page.getByRole('region', { name: 'Answer' })).toBeVisible()

  await page.getByRole('button', { name: 'Sunset', exact: true }).click()
  await page.getByLabel('Date', { exact: true }).fill('2026-06-21')
  await expect(page.getByText(/^Official sunset on Sun.*21 Jun at 21:1\d, towards 30\d°/)).toBeVisible()
  await expect(direction(page)).toHaveValue(/^30\d$/)
  await expect(page.getByText(
    /^The sun disappears behind the forest at 20:\d\d, \d+ minutes before the official sunset\./,
  )).toBeVisible()
  await expect(page.getByText(/^Sunset (free|never)/)).toBeVisible()
  await expect(page.locator('[data-sky-path]')).toBeAttached()
  await expect(page.locator('[data-year-band]').first()).toBeAttached()

  // The slider moves the disc and the line on the map.
  const slider = page.getByRole('slider', { name: 'Time of day' })
  const disc = page.locator('[data-sky-disc] circle')
  const before = await disc.getAttribute('cx')
  await slider.press('PageDown')
  await expect(disc).not.toHaveAttribute('cx', before!)
  await info.attach('light', { body: await page.screenshot(), contentType: 'image/png' })
  await page.screenshot({ path: 'test-results/sky-light.png' })

  // Turned by hand, then back to the date.
  await direction(page).fill('100')
  await expect(page.getByText('Direction changed by you.')).toBeVisible()
  await page.getByRole('button', { name: 'Previous day' }).click()
  await expect(direction(page)).toHaveValue('100')
  await page.getByRole('button', { name: 'Follow the date' }).click()
  await expect(direction(page)).toHaveValue(/^30\d$/)

  await expect.poll(() => mapBrightness(page)).toBeGreaterThan(150)
  await page.getByRole('button', { name: 'Dark', exact: true }).click()
  await expect.poll(() => mapBrightness(page), { timeout: 30_000 }).toBeLessThan(100)
  await page.screenshot({ path: 'test-results/sky-dark.png' })
  await page.getByRole('button', { name: 'Red', exact: true }).click()
  await expect.poll(() => otherColours(page)).toBeLessThanOrEqual(2)
  await page.screenshot({ path: 'test-results/sky-red.png' })

  // Remembered.
  await page.reload()
  await expect(page.getByRole('button', { name: 'Red', exact: true }))
    .toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('html')).toHaveAttribute('data-night', 'red')

  // And back to day.
  await page.getByRole('button', { name: 'Dark', exact: true }).click()
  await page.getByRole('button', { name: 'Light', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-night', 'off')
})

test('red mode has no other colour in a heatmap and its messages', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await calculate(page, 'area', `/#m=area&a=47.95,12.55;47.95,12.60;47.98,12.60&d=${DATASET}`)
  await expect(page.getByRole('button', { name: 'Spot 1', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Red', exact: true }).click()
  await page.getByRole('button', { name: 'Planet', exact: true }).click()
  await page.getByLabel('Date', { exact: true }).fill('2026-06-21')
  await page.getByLabel('Time', { exact: true }).fill('13:00')
  await expect(page.getByText(/^Jupiter (on|is below)/)).toBeVisible()
  await expect.poll(() => otherColours(page)).toBeLessThanOrEqual(2)
  await page.screenshot({ path: 'test-results/sky-red-area.png' })
})

test('a goal fits on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/#m=point&p=47.96,12.57&d=${DATASET}&sky=moonrise&date=2026-06-21`)
  await expect(page.getByText(/^Official moonrise on/)).toBeAttached()
  await expect(page.getByRole('button', { name: 'Calculate' })).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: 'test-results/sky-phone.png' })
})
