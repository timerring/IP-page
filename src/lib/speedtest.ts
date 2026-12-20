import type { ConfigOptions } from '@cloudflare/speedtest'
import { fetchWithTimeout } from './net'

/** Largest single download request of a test, in MB. Picks one of the plans below. */
export const SIZES = [1, 10, 50, 100] as const
export type Size = (typeof SIZES)[number]
export const DEFAULT_SIZE: Size = 10

type Step = [bytes: number, count: number]

/**
 * Request sizes per plan, smallest first. The engine skips the remaining, larger steps of a direction as soon as
 * one request takes longer than a second, so a slow connection never reaches the big payloads.
 */
const PLANS: Record<Size, { down: Step[]; up: Step[] }> = {
  1: { down: [[1e6, 4]], up: [[1e6, 4]] },
  10: { down: [[1e6, 2], [1e7, 4]], up: [[1e6, 2], [5e6, 4]] },
  50: { down: [[1e6, 2], [1e7, 2], [5e7, 3]], up: [[1e6, 2], [5e6, 2], [1.5e7, 3]] },
  100: { down: [[1e6, 2], [1e7, 2], [2.5e7, 2], [1e8, 3]], up: [[1e6, 2], [5e6, 2], [1e7, 2], [2.5e7, 3]] },
}

/** A tiny first request per direction: it opens the connection so the handshake is not timed with the payload. */
const WARMUP = 1e5

type Measurements = NonNullable<ConfigOptions['measurements']>

export function measurementsFor(size: Size): Measurements {
  const { down, up } = PLANS[size]
  const steps = (type: 'download' | 'upload', list: Step[]): Measurements => [
    { type, bytes: WARMUP, count: 1, bypassMinDuration: true },
    ...list.map(([bytes, count]) => ({ type, bytes, count })),
  ]
  return [{ type: 'latency', numPackets: 20 }, ...steps('download', down), ...steps('upload', up)]
}

/** Upper bound of the data a full run transfers, in MB. */
export function maxTransferMB(size: Size): number {
  const { down, up } = PLANS[size]
  const sum = (list: Step[]) => list.reduce((n, [bytes, count]) => n + bytes * count, WARMUP)
  return Math.round((sum(down) + sum(up)) / 1e6)
}

export const CF_HOST = 'speed.cloudflare.com'

/** Where the test runs: Cloudflare's public speed test server, or this site's own endpoints on the same edge network. */
export type Target = 'cloudflare' | 'self'

/**
 * Some networks and proxy rules drop connections to speed.cloudflare.com while the rest of Cloudflare stays
 * reachable. The test then falls back to this site's /api/speed endpoints, which answer the same protocol.
 */
export async function pickTarget(): Promise<Target> {
  try {
    const res = await fetchWithTimeout(`https://${CF_HOST}/__down?bytes=0`, { timeout: 5000 })
    if (res.ok) return 'cloudflare'
  } catch {
    /* unreachable or blocked */
  }
  return 'self'
}

export function engineConfig(size: Size, target: Target): ConfigOptions {
  return {
    autoStart: false,
    measurements: measurementsFor(size),
    ...(target === 'self' && {
      measurementTargets: [location.origin],
      measurementDownloadPath: '/api/speed/down',
      measurementUploadPath: '/api/speed/up',
    }),
    // The library reports every finished test to Cloudflare by default. This site keeps results in the browser.
    logAimApiUrl: null,
    logMeasurementApiUrl: null,
    // Give up on a single request that stalls, so a dead link ends the test and does not hang it.
    abortRequestDuration: 60000,
  }
}
