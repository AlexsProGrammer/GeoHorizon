/** Answers every request that would reach the backend, so none is needed. */

import { crc32, deflateSync } from 'node:zlib'
import type { Page } from '@playwright/test'

/** A valid PMTiles file without any tiles. */
function emptyPmtiles(): Buffer {
  const h = Buffer.alloc(127)
  const u64 = (offset: number, value: number) => h.writeBigUInt64LE(BigInt(value), offset)
  h.write('PMTiles', 0)
  h[7] = 3
  u64(8, 127); u64(16, 1)    // root directory: one zero byte
  u64(24, 128); u64(32, 2)   // metadata: {}
  u64(40, 130); u64(56, 130) // no leaf directories, no tiles
  h[96] = h[97] = h[98] = h[99] = 1 // clustered, uncompressed, vector tiles
  h[101] = 14                // max zoom
  ;[107e6, 473e6].forEach((v, i) => h.writeInt32LE(v, 102 + 4 * i))
  ;[132e6, 490e6].forEach((v, i) => h.writeInt32LE(v, 110 + 4 * i))
  h[118] = 10
  h.writeInt32LE(126e6, 119); h.writeInt32LE(479e6, 123)
  return Buffer.concat([h, Buffer.from([0]), Buffer.from('{}')])
}

/** A square PNG in one colour. */
export function png(size: number, rgb: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 2], 8) // 8 bits per channel, RGB
  // Every row starts with its filter type, here none.
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, Buffer.from(rgb))])
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array<Buffer>(size).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// 500 m, encoded as (500 + 10000) * 10 over the three channels.
const TERRAIN = png(256, [1, 154, 40])
const BASE_MAP = emptyPmtiles()

export const DATASET = 'dem.tif'

const coverage = {
  type: 'Polygon',
  coordinates: [[[12.4, 47.8], [12.8, 47.8], [12.8, 48.1], [12.4, 48.1], [12.4, 47.8]]],
}

const RESPONSES: Record<string, unknown> = {
  '/api/viewshed/datasets': {
    limits: { max_area_points: 50_000, max_area_side_m: 40_000, rays_per_s: 20_000 },
    datasets: [
      {
        filename: DATASET, role: 'detail', crs: 'EPSG:25832', cell_size_m: 5,
        coverage, bounds: [12.4, 47.8, 12.8, 48.1],
      },
    ],
  },
  '/api/viewshed/elevation': { elevation: 500 },
  '/api/ingest/scan': { files: [] },
  '/api/ingest/datasets': { datasets: [] },
  '/api/favourites': { favourites: [] },
}

export async function mockServer(page: Page) {
  await page.route('**/api/**', (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname.startsWith('/api/viewshed/terrain/')) {
      return route.fulfill({ contentType: 'image/png', body: TERRAIN })
    }
    return pathname in RESPONSES
      ? route.fulfill({ json: RESPONSES[pathname] })
      : route.fulfill({ status: 404, json: { detail: `Not mocked: ${pathname}` } })
  })
  // Without a base map the map never finishes loading.
  await page.route('**/tiles/**', (route) => {
    const range = /bytes=(\d+)-(\d+)/.exec(route.request().headers()['range'] ?? '')
    const start = Number(range?.[1] ?? 0)
    const end = Math.min(Number(range?.[2] ?? BASE_MAP.length - 1), BASE_MAP.length - 1)
    return route.fulfill({
      status: 206,
      headers: { 'content-range': `bytes ${start}-${end}/${BASE_MAP.length}` },
      contentType: 'application/octet-stream',
      body: BASE_MAP.subarray(start, end + 1),
    })
  })
}
