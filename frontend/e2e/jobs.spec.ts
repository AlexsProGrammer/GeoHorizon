import { expect, test, type WebSocketRoute } from '@playwright/test'
import { areaResult } from './fixtures'
import { DATASET, mockServer } from './mockServer'

test('an area search goes on while you look at a point', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await mockServer(page)
  let cancelled = false
  await page.route('**/api/viewshed/cancel/**', (route) => {
    cancelled = true
    return route.fulfill({ status: 404, json: {} })
  })
  await page.route('**/api/viewshed/area-search', (route) =>
    route.fulfill({ json: { task_id: 'area', warnings: [] } }),
  )
  await page.route('**/api/viewshed/result/area', (route) => route.fulfill({ json: areaResult }))
  let progress!: WebSocketRoute
  await page.routeWebSocket('**/api/ws/progress/area', (socket) => void (progress = socket))
  const send = (state: string, percent: number) =>
    progress.send(JSON.stringify({ id: 'area', state, progress: percent, step: 'Working', error: null }))

  await page.goto(`/#m=area&a=47.95,12.55;47.95,12.60;47.98,12.60&d=${DATASET}`)
  await page.getByRole('button', { name: 'Search Area' }).click()
  await expect.poll(() => progress).toBeTruthy()
  send('RUNNING', 40)

  await page.getByRole('button', { name: 'Point', exact: true }).click()
  await expect(page.getByRole('img', { name: 'Calculating, 40%' })).toBeVisible()
  send('SUCCESS', 100)
  await expect(page.getByRole('img', { name: /^Calculating/ })).toBeHidden()

  await page.getByRole('button', { name: /^Area/ }).click()
  await expect(page.getByRole('button', { name: 'Spot 1', exact: true })).toBeVisible()
  expect(cancelled).toBe(false)
  expect(errors).toEqual([])
})

test('a waiting search says what it waits for', async ({ page }) => {
  await mockServer(page)
  await page.route('**/api/viewshed/area-search', (route) =>
    route.fulfill({ json: { task_id: 'area', warnings: [] } }),
  )
  let progress!: WebSocketRoute
  await page.routeWebSocket('**/api/ws/progress/area', (socket) => void (progress = socket))
  const send = (record: object) =>
    progress.send(JSON.stringify({ id: 'area', progress: 0, error: null, ...record }))

  await page.goto(`/#m=area&a=47.95,12.55;47.95,12.60;47.98,12.60&d=${DATASET}`)
  await expect(page.getByText(/≈ [\d,.]+ positions, about/)).toBeVisible()
  await page.getByRole('button', { name: 'Search Area' }).click()
  await expect.poll(() => progress).toBeTruthy()

  const waiting = { state: 'QUEUED', step: 'Waiting for a free worker' }
  send({ ...waiting, worker_available: false })
  await expect(page.getByText('The calculation service is not running')).toBeVisible()
  send({ ...waiting, worker_available: true })
  await expect(page.getByText('Waiting for a free worker')).toBeVisible()

  send({ state: 'RUNNING', progress: 20, step: 'Scoring positions' })
  await expect(page.getByText('Scoring positions')).toBeVisible()
  send({ state: 'RUNNING', progress: 35, step: 'Scoring positions' })
  await expect(page.getByText(/^About .+ left$/)).toBeVisible()
})
