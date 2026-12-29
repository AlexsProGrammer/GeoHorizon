import { expect, test, type WebSocketRoute } from '@playwright/test'
import { areaResult } from './fixtures'
import { DATASET, mockServer } from './mockServer'

test('a spot says when its rating depends on the tree height', async ({ page }) => {
  await mockServer(page)
  const result = structuredClone(areaResult)
  result.features[0].properties.score_range = [0.6, 0.9]
  result.features[1].properties.score_range = [0.5, 0.5]
  await page.route('**/api/viewshed/area-search', (route) =>
    route.fulfill({ json: { task_id: 'area', warnings: [] } }),
  )
  await page.route('**/api/viewshed/result/area', (route) => route.fulfill({ json: result }))
  let progress!: WebSocketRoute
  await page.routeWebSocket('**/api/ws/progress/area', (socket) => void (progress = socket))

  await page.goto(`/#m=area&a=47.95,12.55;47.95,12.60;47.98,12.60&d=${DATASET}`)
  await page.getByRole('button', { name: 'Calculate' }).click()
  await expect.poll(() => progress).toBeTruthy()
  progress.send(JSON.stringify({ id: 'area', state: 'SUCCESS', progress: 100, step: '', error: null }))

  await expect(page.getByRole('cell', { name: /60–90%/ })).toContainText('depends on tree height')
  await expect(page.getByText('depends on tree height')).toHaveCount(1)
})

/** A vector tile with one square that fills it, in the layer ``vegetation``. */
function forestTile(): Buffer {
  const varint = (n: number): number[] => (n < 128 ? [n] : [(n & 127) | 128, ...varint(n >> 7)])
  const field = (id: number, data: number[] | Buffer) => [(id << 3) | 2, ...varint(data.length), ...data]
  const number = (id: number, n: number) => [id << 3, ...varint(n)]
  const text = (value: string) => [...Buffer.from(value)]
  const zigzag = (n: number) => (n << 1) ^ (n >> 31)

  const values = [field(1, text('way')), number(5, 42)] // a string and an unsigned integer
  const geometry = [
    9, zigzag(0), zigzag(0), // move to
    26, zigzag(4096), zigzag(0), zigzag(0), zigzag(4096), zigzag(-4096), zigzag(0), // lines
    15, // close
  ].flatMap(varint)
  const feature = [...field(2, [0, 0, 1, 1]), ...number(3, 3), ...field(4, geometry)]
  const layer = [
    ...number(15, 2),
    ...field(1, text('vegetation')),
    ...field(2, feature),
    ...field(3, text('osm_type')),
    ...field(3, text('osm_id')),
    ...values.flatMap((value) => field(4, value)),
    ...number(5, 4096),
  ]
  return Buffer.from(field(3, layer))
}

test('the height of a forest can be entered by hand', async ({ page }) => {
  await mockServer(page)
  let saved: unknown = null
  await page.route('**/api/viewshed/obstacles/**', (route) =>
    route.fulfill({ contentType: 'application/vnd.mapbox-vector-tile', body: forestTile() }),
  )
  await page.route('**/api/ingest/heights/way/42', (route) => {
    saved = route.request().postDataJSON()
    return route.fulfill({ json: saved })
  })
  // A position is opened at zoom 13; the layer is hidden below 12.
  await page.goto(`/#m=point&p=47.95,12.6&d=${DATASET}`)
  await expect(page.locator('.maplibregl-ctrl-scale')).toBeVisible() // the map is ready
  await page.getByText('Data', { exact: true }).click()
  await page.getByRole('checkbox', { name: /^Forests and buildings/ }).check()

  const map = page.locator('.maplibregl-canvas')
  const editor = page.getByRole('form', { name: 'Height of an obstacle' })
  await expect(async () => {
    await map.click({ position: { x: 200, y: 300 } }) // until the tile is drawn
    await expect(editor).toBeVisible({ timeout: 500 })
  }).toPass()
  await expect(editor).toContainText('No height is known')
  await editor.getByRole('spinbutton', { name: 'Height in metres' }).fill('12')
  await editor.getByRole('button', { name: 'Save' }).click()

  await expect(editor).toBeHidden()
  expect(saved).toEqual({ height: 12 })
})
