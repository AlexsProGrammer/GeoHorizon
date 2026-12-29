import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'
import type { HorizonEntry, PointView } from '../src/services/api'
import { DATASET, mockServer, png } from './mockServer'

const POINT = `/#m=point&p=47.96,12.57&d=${DATASET}&r=2`

let errors: string[]

test.beforeEach(async ({ page }) => {
  errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await mockServer(page)
})

test.afterEach(() => expect(errors).toEqual([]))

// The map is drawn in software here, which is slow on a busy machine.
test.describe.configure({ timeout: 120_000 })
const DRAWN = { timeout: 30_000 }

/** Forest to the east, open elsewhere. */
const horizon: HorizonEntry[] = Array.from({ length: 720 }, (_, i) => {
  const forest = i >= 120 && i <= 280
  return {
    azimuth: i / 2, angle_deg: forest ? 9 : 0, blocker_km: forest ? 0.04 : 1.5,
    checked_km: 100, status: forest ? 'blocked' : 'open', kind: forest ? 2 : 1,
    farthest_km: 1.5, visible_km2: 0.002, ...(forest && { assumed: true }),
  }
})

const result: PointView = {
  type: 'PointView',
  observer: [12.57, 47.96],
  ground_m: 500,
  eye_m: 501.8,
  relief_m: 35,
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

/** Calculate the point; returns how often it was asked to. */
async function calculate(page: Page) {
  const requests = { point: 0 }
  await page.route('**/api/viewshed/point', (route) => {
    requests.point++
    return route.fulfill({ json: { task_id: 'point', warnings: [] } })
  })
  await page.route('**/api/viewshed/result/point', (route) => route.fulfill({ json: result }))
  // Visible everywhere.
  await page.route('**/api/viewshed/result/point/layers/ground', (route) =>
    route.fulfill({ contentType: 'image/png', body: png(64, [34, 197, 94]) }))
  let progress: WebSocketRoute | undefined
  await page.routeWebSocket('**/api/ws/progress/point', (socket) => void (progress = socket))
  await page.goto(POINT)
  await page.getByRole('button', { name: 'Calculate' }).click()
  await expect.poll(() => progress).toBeTruthy()
  progress!.send(
    JSON.stringify({ id: 'point', state: 'SUCCESS', progress: 100, step: 'Complete', error: null }),
  )
  await expect(page.getByRole('region', { name: 'Answer' })).toBeVisible()
  return requests
}

/** The colour on screen, relative to the middle of the map. */
async function greenness(page: Page, dx: number, dy: number): Promise<number> {
  const box = (await page.locator('.maplibregl-canvas').boundingBox())!
  const clip = { x: box.x + box.width / 2 + dx, y: box.y + box.height / 2 + dy, width: 1, height: 1 }
  const image = (await page.screenshot({ clip })).toString('base64')
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
    const context = new OffscreenCanvas(1, 1).getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    const [red, green] = context.getImageData(0, 0, 1, 1).data
    return green - red
  }, image)
}

const chart = (page: Page) => page.getByRole('group', { name: /^Horizon chart/ }).locator('svg')

async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 })
  await page.mouse.up()
}

test('the header answers, and the chart turns the cone without calculating', async ({ page }) => {
  const requests = await calculate(page)
  const answer = page.getByRole('region', { name: 'Answer' })
  await expect(answer.getByRole('heading', { name: 'Good place for a sunset' })).toBeVisible()
  await expect(answer.getByText('100% open')).toBeVisible()
  await expect(answer.getByText('Free above 2° across the whole view')).toBeVisible()
  // The visible ground is on the map, west of the observer.
  await expect.poll(() => greenness(page, -60, 40), DRAWN).toBeGreaterThan(40)

  // Drag the window from west (270°) to east-south-east (115°).
  await chart(page).scrollIntoViewIfNeeded()
  const window = (await chart(page).locator('rect[data-cone]').boundingBox())!
  const width = (await chart(page).boundingBox())!.width - 30
  await drag(page, { x: window.x + window.width / 2, y: window.y + 15 }, (-width * 155) / 360, 0)

  const direction = page.getByRole('slider', { name: 'Direction' })
  await expect.poll(async () => Number(await direction.inputValue())).toBeLessThan(118)
  await expect.poll(async () => Number(await direction.inputValue())).toBeGreaterThan(112)
  await expect(answer.getByRole('heading', { name: 'Mostly blocked' })).toBeVisible()
  await expect(answer.getByText(/Highest obstacle: 9\.0° at .*\(forest\)/)).toBeVisible()
  await expect(answer.getByText('Assumes 25 m high trees.')).toBeVisible()
  await expect(page.getByText('Settings changed, calculate again.')).toBeHidden()
  // The west is now outside the cone, and dimmed.
  await expect.poll(() => greenness(page, -60, 0), DRAWN).toBeLessThan(80)
  expect(requests.point).toBe(1)

  // Its right edge widens the cone, the line moves "Free above".
  const turned = (await chart(page).locator('rect[data-cone]').boundingBox())!
  await drag(page, { x: turned.x + turned.width, y: turned.y + 15 }, 30, 0)
  await expect.poll(async () =>
    Number(await page.getByRole('slider', { name: 'Width of view' }).inputValue()),
  ).toBeGreaterThan(60)
  const line = (await chart(page).locator('line[data-target]').boundingBox())!
  await drag(page, { x: line.x + 40, y: line.y }, 0, -40)
  await expect.poll(async () =>
    Number(await page.getByRole('slider', { name: 'Free above' }).inputValue()),
  ).toBeGreaterThan(3)
  expect(requests.point).toBe(1)
})

test('the chart can be read with the keyboard and saved as a picture', async ({ page }) => {
  await calculate(page)
  await page.getByRole('group', { name: /^Horizon chart/ }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByText(/^270\.5°: 0\.0° high, hills, 1\.50 km away · Esc/)).toBeVisible()
  await page.keyboard.press('Shift+ArrowRight')
  await expect(page.getByText(/^280\.5°:/)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByText(/^Free above 2°\. Hover/)).toBeVisible()

  await page.getByRole('button', { name: 'Zoom to the cone' }).click()
  await expect(page.getByRole('button', { name: 'Show all directions' })).toBeVisible()

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Copy picture' }).click()
  expect((await download).suggestedFilename()).toMatch(/^geohorizon-horizon-.*\.png$/)
})
