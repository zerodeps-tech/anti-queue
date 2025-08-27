// apps/valkey/api.mjs (пример)
import { startApi } from '../../utils/http.mjs'
import { jsonSink, now, nowNS, since } from '../../utils/metrics.mjs'
import { log } from '../../utils/logger.mjs'
import { createClient } from '@valkey/client'
import { num } from '../../utils/math.mjs'

const {
  API_PORT = 8080,
  VALKEY_STREAM = 'tasks.stream',
  VALKEY_URL: RAW_URL = 'valkey://valkey:6379',
  VALKEY_TRIM_MODE = 'approx',
  VALKEY_MAXLEN: RAW_MAXLEN = '0'
} = process.env

const VALKEY_URL = (RAW_URL || '').replace(/"/g, '')
const VALKEY_MAXLEN = num(RAW_MAXLEN) || 0

const writeDurable = jsonSink('/data/logs/valkey_durable.json')

const client = createClient({ url: VALKEY_URL })

await client.connect()

/**
 * @param {string} stream
 * @param {string[]} fields
 * @returns {string}
 */
function buildXaddArgs(stream, fields) {
  const args = ['XADD', stream]

  if (VALKEY_TRIM_MODE !== 'none' && VALKEY_MAXLEN > 0) {
    args.push('MAXLEN', VALKEY_TRIM_MODE === 'approx' ? '~' : '=', VALKEY_MAXLEN.toString())
  }

  args.push('*', ...fields)
  return args
}

/**
 * @param {object} task
 */
async function handler(task) {
  const t0 = nowNS()
  const record = task && task.created_at != null ? task : { ...(task || {}), created_at: Date.now() }

  const fields = [
    'id',
    (record.id ?? '').toString(),
    'payload',
    JSON.stringify(record.payload ?? {}),
    'ts',
    record.created_at.toString()
  ]

  await client.sendCommand(buildXaddArgs(VALKEY_STREAM, fields))

  writeDurable({ ts: now(), time: since(t0) })
}

const server = startApi({
  port: parseInt(API_PORT, 10),
  handler,
  metricsPath: '/data/logs/valkey_api_latency.json'
})

log('VALKEY API ready', {
  VALKEY_STREAM,
  VALKEY_URL,
  VALKEY_TRIM_MODE,
  VALKEY_MAXLEN
})

process.on('SIGTERM', async () => {
  try {
    await client.quit()
  } catch {
    //
  }

  server.close()
})
