import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'
import type { HorizonEntry, PointView, SightResult } from '../src/services/api'
import type { ServerFavourite } from '../src/services/favourites'
import { DATASET, mockServer, png } from './mockServer'

let errors: string[]

test.beforeEach(async ({ page }) => {
  errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await mockServer(page)
})

test.afterEach(() => expect(errors).toEqual([]))

// The map is drawn in software here, which is slow on a busy machine.
test.describe.configure({ timeout: 120_000 })

function pointView(lng: number, lat: number, angle: number): PointView {
  const horizon: HorizonEntry[] = Array.from({ length: 720 }, (_, i) => ({
    azimuth: i / 2, angle_deg: angle, blocker_km: 1.5, checked_km: i > 600 ? 5 : 100,
    status: i > 600 ? 'unknown' : angle > 2 ? 'blocked' : 'open', kind: 1,
    farthest_km: 1 + angle, visible_km2: 0.002,
  }))
  return {
    type: 'PointView', observer: [lng, lat], ground_m: 500, eye_m: 501.8, relief_m: 35,
    summary: {
      score: 1, known_fraction: 1, mean_horizon_deg: angle, worst_horizon_deg: angle,
      worst_azimuth: 0, checked_km: 100, view_distance_km: 1.5, largest_blocked_deg: 0,
      ground_m: 500, eye_m: 501.8,
    },
    horizon,
    peaks: [
      { name: 'Hochfelln', height_m: 1674, lng: 12.56, lat: 47.95, azimuth: 270,
        distance_km: 23, angle_deg: 2.5, visible: true },
      { name: 'Hidden Top', height_m: 900, lng: 12.6, lat: 47.95, azimuth: 90,
        distance_km: 9, angle_deg: 0.5, visible: false },
    ],
    path_distance_m: 20,
    samples: { type: 'FeatureCollection', features: [] },
    meta: {
      settings: {
        dataset: DATASET, azimuth: 270, fov: 40, target_altitude_deg: 2, horizon_km: 100,
        radius_km: 10, observer_height: 1.8, tree_height: 25, building_height: 15, lng, lat,
      },
      count: 0, display_spacing_m: 25, warnings: [], peaks_limited: true,
      ground: {
        corners: [[12.54, 47.978], [12.6, 47.978], [12.6, 47.942], [12.54, 47.942]],
        metres_per_pixel: 62.5,
      },
    },
  }
}

/** Point jobs that finish at once; the skyline is higher for each further north. */
async function mockPoints(page: Page) {
  const results = new Map<string, PointView>()
  await page.route('**/api/viewshed/point', (route) => {
    const { lng, lat } = route.request().postDataJSON() as { lng: number; lat: number }
    const id = `point-${results.size}`
    results.set(id, pointView(lng, lat, lat > 47.965 ? 6 : 0.5))
    return route.fulfill({ json: { task_id: id, warnings: [] } })
  })
  const last = (url: string) => new URL(url).pathname.split('/').pop()!
  await page.route('**/api/viewshed/status/*', (route) => route.fulfill({
    json: { id: last(route.request().url()), state: 'SUCCESS', progress: 100, error: null },
  }))
  await page.route('**/api/viewshed/result/*', (route) =>
    route.fulfill({ json: results.get(last(route.request().url())) }))
  await page.route('**/api/viewshed/result/*/layers/ground', (route) =>
    route.fulfill({ contentType: 'image/png', body: png(64, [34, 197, 94]) }))
}

async function finishJob(page: Page, id: string, press: () => Promise<void>) {
  let progress: WebSocketRoute | undefined
  await page.routeWebSocket(`**/api/ws/progress/${id}`, (socket) => void (progress = socket))
  await press()
  await expect.poll(() => progress).toBeTruthy()
  progress!.send(JSON.stringify(
    { id, state: 'SUCCESS', progress: 100, step: 'Complete', error: null }))
}

/** A list of favourites kept by the mocked server. */
async function mockFavourites(page: Page, start: ServerFavourite[] = []) {
  const list = [...start]
  await page.route('**/api/favourites', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { favourites: list } })
    const body = route.request().postDataJSON() as { name: string; view: string }
    const made = favourite(list.length + 1, body.name, body.view)
    list.push(made)
    return route.fulfill({ status: 201, json: made })
  })
  return list
}

const favourite = (id: number, name: string, view: string, lat = 47.96): ServerFavourite => ({
  id, name, view, lng: 12.57, lat, note: null, visited_on: null, seen: null,
  created_at: '2026-12-29T00:00:00Z',
})

const panel = (page: Page) => page.getByText('Share and favourites')

test('favourites of this browser are copied to the server, and shown as stars', async ({ page }) => {
  const list = await mockFavourites(page)
  await page.addInitScript(() => localStorage.setItem('geohorizon.favourites',
    JSON.stringify([{ name: 'Home', view: 'm=point&p=47.96000%2C12.57000' }])))
  await page.goto('/')
  await panel(page).click()

  await expect(page.getByText('everyone in your network sees', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Copy to the server' }).click()

  await expect(page.getByRole('list', { name: 'Favourites' }).getByText('Home')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copy to the server' })).toBeHidden()
  await expect(page.getByRole('button', { name: 'Favourite Home' })).toBeVisible()
  expect(list).toHaveLength(1)
  // The ones in this browser stay.
  expect(await page.evaluate(() => localStorage.getItem('geohorizon.favourites'))).toContain('Home')

  await page.getByRole('checkbox', { name: 'Show as stars on the map' }).uncheck()
  await expect(page.getByRole('button', { name: 'Favourite Home' })).toBeHidden()
})

test('two favourites are compared in one chart and a table', async ({ page }) => {
  await mockPoints(page)
  await mockFavourites(page, [
    favourite(1, 'Meadow', 'm=point&p=47.96000%2C12.57000'),
    favourite(2, 'Chapel', 'm=point&p=47.97000%2C12.57000', 47.97),
  ])
  await page.goto('/')
  await panel(page).click()

  await page.getByRole('checkbox', { name: 'Compare Meadow' }).check()
  await expect(page.getByRole('button', { name: 'Compare', exact: true })).toBeDisabled()
  await page.getByRole('checkbox', { name: 'Compare Chapel' }).check()
  await page.getByRole('button', { name: 'Compare', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: 'Compare spots' })
  await expect(dialog.getByRole('img', { name: 'Skylines of Meadow, Chapel' })).toBeVisible()
  await expect(dialog.locator('path[data-series]')).toHaveCount(2)
  await expect(dialog.locator('path[data-unknown="0"]')).toHaveAttribute('d', /M/)
  const row = (name: string) => dialog.getByRole('row', { name: new RegExp(`^${name}`) })
  await expect(row('Open share').getByRole('cell').first()).toHaveText('100% ★')
  await expect(row('Highest obstacle').getByRole('cell').nth(1)).toHaveText('6.0°')
  await expect(row('Path distance').getByRole('cell').first()).toHaveText('20 m')
  await expect(row('Sunset').getByRole('cell').first()).toContainText(/\d\d:\d\d/)

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})

test('a point names the peaks it can see, and looks back from them', async ({ page }) => {
  await mockPoints(page)
  await page.goto(`/#m=point&p=47.96,12.57&d=${DATASET}`)
  await finishJob(page, 'point-0', () => page.getByRole('button', { name: 'Calculate' }).click())

  const answer = page.getByRole('region', { name: 'Answer' })
  await expect(answer.getByText('Hochfelln (1674 m, 23 km, 270°)')).toBeVisible()
  await expect(answer.getByText('Hidden Top', { exact: false })).toBeHidden()
  await expect(answer.getByText('only named where a .pbf file', { exact: false })).toBeVisible()
  await expect(page.locator('svg [data-peak]')).toHaveCount(1)
  await expect(page.getByRole('button', { name: /^Hochfelln \(1674 m/ }).first()).toBeVisible()

  await page.getByRole('button', { name: 'Look the other way' }).click()
  await expect(page.getByRole('button', { name: 'See a target' }))
    .toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('47.96000, 12.57000')).toBeVisible()
})

const sight: SightResult = {
  type: 'Sight',
  target: { lng: 12.57, lat: 47.96, ground_m: 900, height_m: 10 },
  cells: [0, 1, 2, 3],
  states: [0, 1, 2, 3],
  missed_m: [0, 1.5, 80, null],
  meta: {
    // About the distance between the four cells below.
    settings: { grid_step_m: 2000 } as SightResult['meta']['settings'],
    count: 4, skipped: {}, warnings: [],
    grid: {
      step_m: 500, cols: 2, rows: 2,
      corners: [[12.55, 47.975], [12.59, 47.975], [12.59, 47.945], [12.55, 47.945]],
    },
  },
}

test('from where can the target be seen', async ({ page }) => {
  let asked: Record<string, unknown> = {}
  await page.route('**/api/viewshed/sight', (route) => {
    asked = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({ json: { task_id: 'sight', warnings: [] } })
  })
  await page.route('**/api/viewshed/result/sight', (route) => route.fulfill({ json: sight }))
  await page.goto(`/#m=sight&d=${DATASET}&tp=47.96,12.57&ta=10&tn=Chapel` +
    '&a=47.945,12.55;47.945,12.59;47.975,12.59;47.975,12.55')

  await expect(page.getByRole('button', { name: 'Chapel' })).toBeVisible()
  await finishJob(page, 'sight', () => page.getByRole('button', { name: 'Calculate' }).click())

  await expect(page.getByRole('heading', { name: '2 of 4 positions see Chapel' })).toBeVisible()
  expect(asked).toMatchObject({ target: { lng: 12.57, lat: 47.96 }, target_height: 10 })
  expect(asked).not.toHaveProperty('azimuth')

  // A click on a position says why.
  const map = (await page.locator('.maplibregl-canvas').boundingBox())!
  await page.mouse.click(map.x + map.width / 2 + 40, map.y + map.height / 2 + 40)
  await expect(page.getByText(/visible from here|the line is missed|Not enough data\./).last())
    .toBeVisible()
})

test('outdoor controls are hidden without HTTPS', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'isSecureContext', { value: false }))
  await page.goto('/')

  await expect(page.locator('.maplibregl-ctrl-group').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Check where I am' })).toBeHidden()
  await expect(page.locator('.maplibregl-ctrl-geolocate')).toHaveCount(0)
})

test.describe('on a phone', () => {
  test.use({
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
    permissions: ['geolocation', 'accelerometer', 'gyroscope', 'magnetometer'], geolocation: { latitude: 47.96, longitude: 12.57 },
  })

  test('the position is checked, and the phone turns the view', async ({ page }) => {
    await mockPoints(page)
    await page.routeWebSocket('**/api/ws/progress/*', () => {})
    // The emulated phone says its screen is turned; hold it upright.
    await page.addInitScript(() =>
      Object.defineProperty(screen.orientation, 'angle', { get: () => 0 }))
    await page.goto('/')

    const asked = page.waitForRequest('**/api/viewshed/point')
    await page.getByRole('button', { name: 'Check where I am' }).click()
    expect((await asked).postDataJSON()).toMatchObject({ lat: 47.96, lng: 12.57 })

    await page.getByRole('button', { name: 'Resize the panel' }).click()
    await page.getByRole('button', { name: 'Point the phone' }).click()
    // Flat, turned a quarter to the left of north: magnetic west.
    await expect.poll(async () => {
      await page.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent(
        'deviceorientationabsolute', { alpha: 90, beta: 0, gamma: 0, absolute: true })))
      return page.getByText(/The phone points to \d+° \(true north\)/).textContent({ timeout: 500 })
        .catch(() => null)
    }).toMatch(/27[45]°/)
  })
})

test('the last results can be read without the server', async ({ page }) => {
  await mockPoints(page)
  await page.goto(`/#m=point&p=47.96,12.57&d=${DATASET}`)
  await finishJob(page, 'point-0', () => page.getByRole('button', { name: 'Calculate' }).click())
  await expect(page.getByRole('region', { name: 'Answer' })).toBeVisible()
  await page.waitForTimeout(2000) // saved a moment after the result

  await page.route('**/api/**', (route) => route.abort())
  await page.goto('/')

  await expect(page.getByText('No connection to the server.', { exact: false })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Answer' })).toBeVisible()
})

test.describe('with its service worker', () => {
  test.use({ serviceWorkers: 'allow' })

  test('the app opens without a connection', async ({ page, context }) => {
    await page.goto('/')
    await page.evaluate(() => navigator.serviceWorker.ready)
    await expect.poll(() => page.evaluate(async () =>
      (await (await caches.open('geohorizon-app')).keys()).length)).toBeGreaterThan(2)

    await context.setOffline(true)
    await page.reload()

    await expect(page.getByRole('heading', { name: 'GeoHorizon' })).toBeVisible()
  })
})
