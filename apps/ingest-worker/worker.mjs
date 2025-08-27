import { jsonSink } from '../../utils/metrics.mjs'
import { log } from '../../utils/logger.mjs'
import { BaseWorker } from '../../utils/base-worker.mjs'
import { IngestSource } from './ingest-src.mjs'
import { num } from '../../utils/math.mjs'

const {
  PGHOST_MAIN,
  PGPORT_MAIN,
  PGUSER,
  PGPASSWORD,
  PGDATABASE,

  PGHOST_INGEST,
  PGPORT_INGEST,

  MODE = 'fast'
} = process.env

const BATCH_SIZE = num(process.env.BATCH_SIZE) || 200
const CONCURRENCY = num(process.env.CONCURRENCY) || 25
const LEASE_MS = num(process.env.LEASE_MS) || 120_000
const LEASE_INTERVAL = Math.max(10_000, LEASE_MS)

const writeCommitted = jsonSink('/data/logs/ingest_committed.json')
const writeBacklog = jsonSink('/data/logs/ingest_backlog.json')
const writeDBCount = jsonSink('/data/logs/ingest_bd_count.json')

const source = new IngestSource({
  db: {
    host: PGHOST_INGEST,
    port: PGPORT_INGEST,
    user: PGUSER,
    password: PGPASSWORD,
    database: PGDATABASE
  },
  leaseMs: LEASE_INTERVAL
})

const worker = new BaseWorker({
  source,
  db: {
    host: PGHOST_MAIN,
    port: PGPORT_MAIN,
    user: PGUSER,
    password: PGPASSWORD,
    database: PGDATABASE
  },
  batchSize: BATCH_SIZE,
  concurrency: CONCURRENCY,
  mode: MODE,
  writeCommitted,
  writeBacklog,
  writeDBCount
})

await worker.start()

process.on('SIGTERM', async () => {
  log('SIGTERM')
  try {
    await worker?.stop?.()
  } catch {
    //
  }
})
