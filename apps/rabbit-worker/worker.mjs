import { jsonSink } from '../../utils/metrics.mjs'
import { BaseWorker } from '../../utils/base-worker.mjs'
import { log } from '../../utils/logger.mjs'
import { RabbitSource } from './rabbit-src.mjs'
import { num } from '../../utils/math.mjs'

const {
  PGHOST_MAIN,
  PGPORT_MAIN,
  PGUSER,
  PGPASSWORD,
  PGDATABASE,

  MODE = 'fast',

  RABBIT_URL,
  RABBIT_QUEUE
} = process.env

const isFast = MODE === 'fast'

const BATCH_SIZE = num(process.env.BATCH_SIZE) || 200
const CONCURRENCY = num(process.env.CONCURRENCY) || 25
const PREFETCH = isFast ? CONCURRENCY * (BATCH_SIZE / 2) : CONCURRENCY

const writeCommitted = jsonSink('/data/logs/rabbit_committed.json')
const writeBacklog = jsonSink('/data/logs/rabbit_backlog.json')
const writeDBCount = jsonSink('/data/logs/rabbit_bd_count.json')

const source = new RabbitSource({
  url: RABBIT_URL,
  queue: RABBIT_QUEUE,
  prefetch: PREFETCH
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
