import { startApi } from '../../utils/http.mjs'
import { jsonSink, now, nowNS, since } from '../../utils/metrics.mjs'
import WAL from '../../utils/wal.mjs'
import { log } from '../../utils/logger.mjs'
import { num } from '../../utils/math.mjs'

const { API_PORT = 8080, WAL_DIR = '/data/wal' } = process.env
const BATCH_SIZE = num(process.env.BATCH_SIZE) || 500

const wal = new WAL({
  dir: WAL_DIR,
  baseName: 'tasks',
  ext: 'seg',
  rotateEveryRecords: BATCH_SIZE,
  rotateIdleMs: 100
})

await wal.init()

const writeDurable = jsonSink('/data/logs/wal_durable.json')

/**
 * @param {object} task
 */
async function handler(task) {
  const t0 = nowNS()
  const record = task && task.created_at != null ? task : { ...(task || {}), created_at: Date.now() }

  wal.append(record)

  await wal.flushing

  writeDurable({
    ts: now(),
    time: since(t0)
  })
}

const server = startApi({
  port: parseInt(API_PORT),
  handler,
  metricsPath: '/data/logs/wal_api_latency.json'
})

log('WAL API ready', {
  WAL_DIR,
  ROTATE_RECORDS: parseInt(BATCH_SIZE)
})

process.on('SIGINT', async () => {
  log('SIGINT')
  try {
    await wal.flush()
  } catch {
    //
  }

  try {
    await wal.close()
  } catch {
    //
  }

  try {
    server.close()
  } catch {
    //
  }
})
