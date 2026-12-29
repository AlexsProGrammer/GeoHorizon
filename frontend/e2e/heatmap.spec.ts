import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'
import type { AreaResult } from '../src/services/api'
import { areaResult } from './fixtures'
import { DATASET, mockServer } from './mockServer'

const AREA = `/#m=area&a=47.95,12.55;47.95,12.60;47.98,12.60;47.98,12.55&d=${DATASET}`
const SIDE = 10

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

/** Every position is open to the west and blocked to the east, by forest. */
const features = Array.from({ length: SIDE * SIDE }, (_, cell) => ({
  ...areaResult.features[0],
  geometry: {
    type: 'Point' as const,
    coordinates: [
      12.55 + (((cell % SIDE) + 0.5) * 0.05) / SIDE,
      47.98 - ((Math.floor(cell / SIDE) + 0.5) * 0.03) / SIDE,
    ],
  },
  properties: {
    ...areaResult.features[0].properties,
    score: 1, score_min: 1, score_max: 1, visible_km2: 4, view_distance_km: 3, cell,
  },
}))

const result: AreaResult = {
  ...areaResult,
  features,
  best: [0],
  best_view: [0],
  meta: {
    ...areaResult.meta,
    settings: { ...areaResult.meta.settings, grid_step_m: 370 },
    count: features.length,
    grid: {
      step_m: 370, cols: SIDE, rows: SIDE,
      corners: [[12.55, 47.98], [12.6, 47.98], [12.6, 47.95], [12.55, 47.95]],
    },
  },
}

function layer(name: string): Buffer {
  const values = name === 'kind' ? new Uint8Array(SIDE * SIDE * 180)
    : name === 'angle' ? new Int16Array(SIDE * SIDE * 180)
    : new Uint16Array(SIDE * SIDE * 180)
  for (let i = 0; i < values.length; i++) {
    const east = i % 180 < 90
    values[i] = { angle: east ? 900 : 0, kind: 2, blocker: 40, checked: 2000, farthest: 300,
      visible: 20 }[name]!
  }
  return Buffer.from(values.buffer)
}

/** Search the area; returns how often it was asked to calculate. */
async function search(page: Page) {
  const requests = { area: 0 }
  await page.route('**/api/viewshed/area-search', (route) => {
    requests.area++
    return route.fulfill({ json: { task_id: 'area', warnings: [] } })
  })
  await page.route('**/api/viewshed/result/area', (route) => route.fulfill({ json: result }))
  await page.route('**/api/viewshed/result/area/layers/*', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      body: layer(route.request().url().split('/').pop()!),
    }),
  )
  await page.route('**/api/viewshed/point', (route) =>
    route.fulfill({ json: { task_id: 'point', warnings: [] } }),
  )
  let progress: WebSocketRoute | undefined
  await page.routeWebSocket('**/api/ws/progress/area', (socket) => void (progress = socket))
  await page.goto(AREA)
  await page.getByRole('button', { name: 'Calculate' }).click()
  await expect.poll(() => progress).toBeTruthy()
  progress!.send(
    JSON.stringify({ id: 'area', state: 'SUCCESS', progress: 100, step: 'Complete', error: null }),
  )
  await expect(page.getByRole('heading', { name: /^Best spots/ })).toBeVisible()
  return requests
}

/** The colour on screen, relative to the middle of the map. */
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

const greenness = async (page: Page) => {
  const [red, green] = await colourAt(page, 37, 31)
  return green - red
}

test('search, turn the cone, look at a position, check it and come back', async ({ page }) => {
  const requests = await search(page)
  await expect.poll(() => greenness(page), DRAWN).toBeGreaterThan(30)

  // Turning recolours the map and the list, without calculating.
  await page.getByRole('button', { name: 'E', exact: true }).click()
  await expect.poll(() => greenness(page), DRAWN).toBeLessThan(-30)
  await expect(page.getByRole('heading', { name: /^Least blocked spots/ })).toBeVisible()
  await expect(page.getByText(
    '100% of the positions are blocked, mostly by forest about 400 m away. ' +
      'Try “Free above” 10°, or a larger area.',
  )).toBeVisible()
  await expect(page.getByText('Settings changed, calculate again.')).toBeHidden()
  expect(requests.area).toBe(1)

  const box = (await page.locator('.maplibregl-canvas').boundingBox())!
  await page.mouse.click(box.x + box.width / 2 + 37, box.y + box.height / 2 + 31)
  const card = page.getByRole('region', { name: 'Selected position' })
  await expect(card.getByRole('heading', { name: '0% open' })).toBeVisible()
  await expect(card.getByText(/forest or trees/)).toBeVisible()
  await card.getByRole('button', { name: 'Best direction here' }).click()
  await expect(card.getByText(/^Widest open section: 180°, from 180° to 358°/)).toBeVisible()
  await expect(card.getByRole('heading', { name: '100% open' })).toBeVisible()
  await expect.poll(() => greenness(page), DRAWN).toBeGreaterThan(30)

  await card.getByRole('button', { name: 'Check this spot' }).click()
  await page.getByRole('button', { name: 'Back to results' }).click()
  await expect(card).toBeVisible()
  await expect.poll(() => greenness(page), DRAWN).toBeGreaterThan(30)
  expect(requests.area).toBe(1)
})

test('the area can be edited after a search', async ({ page }) => {
  await search(page)
  await expect(page.locator('.gh-corner')).toHaveCount(0)
  await page.getByRole('button', { name: 'Edit area' }).click()
  await expect(page.locator('.gh-corner')).toHaveCount(4)
  await page.getByRole('button', { name: 'Corner 1', exact: true }).click({ button: 'right' })
  await expect(page.locator('.gh-corner')).toHaveCount(3)
  await expect(page.getByText('Settings changed, calculate again.')).toBeVisible()

  const middle = page.getByRole('button', { name: 'Add a corner after 1' })
  const at = (await middle.boundingBox())!
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2)
  await page.mouse.down()
  await page.mouse.move(at.x + 30, at.y - 30, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('.gh-corner')).toHaveCount(4)

  await page.getByRole('button', { name: 'Clear' }).click()
  await page.getByRole('button', { name: 'Use the visible map' }).click()
  await expect(page.locator('.gh-corner')).toHaveCount(4)

  // Dragging the inside moves the whole area.
  const corner = page.getByRole('button', { name: 'Corner 1', exact: true })
  const before = (await corner.boundingBox())!
  const canvas = (await page.locator('.maplibregl-canvas').boundingBox())!
  const [x, y] = [canvas.x + canvas.width / 2 + 90, canvas.y + canvas.height / 2 - 40]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 40, y - 20, { steps: 5 })
  await page.mouse.up()
  // About as far as the pointer: on 3D terrain not to the pixel.
  const moved = async () => (await corner.boundingBox())!.x - before.x
  await expect.poll(moved).toBeGreaterThan(30)
  expect(await moved()).toBeLessThan(55)
  await expect(page.locator('.gh-corner')).toHaveCount(4)
})

test('the legend changes what the colours show, and the positions can be shown', async ({ page }) => {
  const requests = await search(page)
  await page.getByRole('button', { name: 'Far landscape' }).click()
  // 300 units of 10 m are 3 of 10 km.
  await expect(page.getByRole('cell', { name: '3.0 km' }).first()).toBeVisible()
  await page.getByRole('combobox', { name: 'Colour by' }).selectOption('area')
  await expect(page.getByRole('cell', { name: '4.0 km²' }).first()).toBeVisible()
  // The best position of the result is 100%: green.
  await expect.poll(() => greenness(page), DRAWN).toBeGreaterThan(30)

  await page.getByRole('combobox', { name: 'Colours' }).selectOption('safe')
  // Yellow instead of green.
  await expect.poll(async () => {
    const [red, green, blue] = await colourAt(page, 37, 31)
    return red > 150 && green > 150 && blue < 150
  }, DRAWN).toBe(true)

  await page.getByRole('checkbox', { name: 'Compare within this area' }).check()
  await expect(page.getByText(/^Colours compare within this area/)).toBeVisible()
  await page.getByRole('checkbox', { name: 'Show positions' }).check()
  expect(requests.area).toBe(1)
})
