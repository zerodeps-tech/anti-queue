import autocannon from 'autocannon'
import { jsonSink, now } from '../../utils/metrics.mjs'
import { log } from '../../utils/logger.mjs'
import { num, percentile } from '../../utils/math.mjs'
import crypto from 'node:crypto'

const TARGET = process.env.TARGET ?? 'http://localhost:8080/tasks'
const RPS = num(process.env.RPS ?? 500)
const DURATION = num(process.env.DURATION ?? 420)
const WARM_DURATION = num(process.env.WARM ?? 30)
const COOL_DURATION = num(process.env.COOLDOWN ?? 30)
const HALF_RPS = Math.max(1, Math.floor(RPS / 2))

const CONNECTIONS = parseInt(process.env.CONNECTIONS ?? Math.min(256, Math.max(1, Math.floor(RPS / 10)) || 1))

const write = jsonSink('/data/logs/load_autocannon.json')

let windowLatencies = []
let windowBytes = 0
let res = 0
let currentAc = null

/**
 *
 * @param {string} param
 * @param {number} param.rate
 * @param {number} param.duration
 * @returns {object}
 */
function makeAc({ rate, duration }) {
  return autocannon({
    url: TARGET,
    connections: CONNECTIONS,
    overallRate: rate,
    duration,
    pipelining: 1,
    requests: [
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        setupRequest: (req) => {
          const id = crypto.randomUUID()

          req.body = JSON.stringify({
            id,
            payload: { size: 1024, weight: crypto.randomBytes(2 * 1024).toString('base64') }
          })
          return req
        }
      }
    ]
  })
}

/**
 * @param {object} ac
 */
function attachMetrics(ac) {
  autocannon.track(ac, { renderProgressBar: false, renderResultsTable: false })

  ac.on('response', (_client, _statusCode, resBytes, responseTime) => {
    res++
    windowLatencies.push(responseTime)
    const bytes = typeof resBytes === 'number' ? resBytes : (resBytes?.length ?? 0)

    windowBytes += bytes
  })

  ac.on('tick', () => {
    const p50 = percentile(windowLatencies, 50)
    const p90 = percentile(windowLatencies, 90)
    const p95 = percentile(windowLatencies, 95)
    const p99 = percentile(windowLatencies, 99)
    const bps = windowBytes

    write({
      ts: now(),
      p50,
      p90,
      p95,
      p99,
      bps,
      res
    })

    windowLatencies = []
    windowBytes = 0
  })
}

/**
 *
 * @param {string} label
 * @param {number} rate
 * @param {number} duration
 */
function runPhase(label, rate, duration) {
  if (!duration) {
    return
  }

  log(`Starting phase ${label}. rate: ${rate} duration: ${duration}`)
  return new Promise((resolve) => {
    const ac = makeAc({ rate, duration })

    currentAc = ac
    attachMetrics(ac)

    ac.on('done', (result) => {
      write({
        ts: now(),
        p50: result.latency.p50,
        p90: result.latency.p90,
        p95: result.latency.p95,
        p99: result.latency.p99,
        bps: result.throughput.average,
        res
      })

      resolve()
    })
  })
}

process.on('SIGINT', () => {
  try {
    currentAc?.stop()
  } catch {
    //
  }
})

await runPhase('warmup', HALF_RPS, WARM_DURATION)
await runPhase('main', RPS, DURATION)
await runPhase('cooldown', HALF_RPS, COOL_DURATION)
