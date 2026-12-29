import { expect, test } from '@playwright/test'
import { mockServer } from './mockServer'

let errors: string[]

test.beforeEach(async ({ page }) => {
  errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await mockServer(page)
})

test.afterEach(() => expect(errors).toEqual([]))

test('a place name can be searched and chosen', async ({ page }) => {
  await page.route('**/api/viewshed/places**', (route) =>
    route.fulfill({
      json: { places: [{ name: 'Traunreut', kind: 'town', ele: null, lng: 12.59, lat: 47.96 }] },
    }),
  )
  await page.goto('/')
  await expect(page.locator('.maplibregl-ctrl-scale')).toBeVisible() // the map is ready
  await page.getByRole('textbox', { name: 'Search for a place or coordinates' }).fill('traun')
  await page.getByRole('button', { name: /^Traunreut/ }).click()
  await expect(page.getByText('47.96000, 12.59000')).toBeVisible()
})

test('a dataset is deleted after a confirmation, and missing data is named', async ({ page }) => {
  let deleted = false
  await page.route('**/api/ingest/datasets**', (route) => {
    if (route.request().method() === 'DELETE') {
      deleted = true
      return route.fulfill({ json: { deleted: 'town.pbf' } })
    }
    return route.fulfill({
      json: {
        datasets: deleted ? [] : [{
          filename: 'town.pbf', kind: 'obstacles', role: null, cell_size_m: null,
          size_bytes: 1_500_000, stats: { counts: { building: 3 } },
          coverage: { type: 'Polygon', coordinates: [] }, imported_at: '2026-12-29T08:00:00Z',
        }],
        warnings: [{
          code: 'NO_FAR_TERRAIN', message: 'Elevation data covers 4% of the 100 km around dem.tif.',
          params: { filename: 'dem.tif' },
        }],
      },
    })
  })
  await page.goto('/')
  await page.getByText('Data', { exact: true }).click()
  await expect(page.getByText(/Distant mountains may be missed/)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Data guide' })).toHaveAttribute('href', /#data-guide$/)

  const button = page.getByRole('button', { name: 'Delete town.pbf' })
  let question = ''
  page.once('dialog', (dialog) => {
    question = dialog.message()
    void dialog.dismiss()
  })
  await button.click()
  expect(question).toContain('town.pbf (1.5 MB)')
  expect(deleted).toBe(false)

  page.once('dialog', (dialog) => void dialog.accept())
  await button.click()
  await expect(button).toBeHidden()
  expect(deleted).toBe(true)
})
