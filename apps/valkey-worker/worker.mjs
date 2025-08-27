import { jsonSink } from '../../utils/metrics.mjs'
import { BaseWorker } from '../../utils/base-worker.mjs'
import { log } from '../../utils/logger.mjs'
import ValkeySource from './valkey-src.mjs'
import { num } from '../../utils/math.mjs'

const {
  PGHOST_MAIN,
  PGPORT_MAIN,
  PGUSER,
  PGPASSWORD,
  PGDATABASE,
  MODE = 'fast',
  VALKEY_URL,
  VALKEY_STREAM = 'tasks.stream',
  VALKEY_GROUP = 'tasks',
  VALKEY_CONSUMER = 'worker-1'
} = process.env

const BATCH_SIZE = num(process.env.BATCH_SIZE) || 200
const CONCURRENCY = num(process.env.CONCURRENCY) || 25
const VALKEY_BLOCK_MS = num(process.env.VALKEY_BLOCK_MS) || 200
const VALKEY_CLAIM_IDLE_MS = num(process.env.VALKEY_CLAIM_IDLE_MS) || 200

const writeCommitted = jsonSink('/data/logs/valkey_committed.json')
const writeBacklog = jsonSink('/data/logs/valkey_backlog.json')
const writeDBCount = jsonSink('/data/logs/valkey_bd_count.json')

const source = new ValkeySource({
  url: VALKEY_URL,
  stream: VALKEY_STREAM,
  group: VALKEY_GROUP,
  consumer: VALKEY_CONSUMER,
  blockMs: VALKEY_BLOCK_MS,
  claimIdleMs: VALKEY_CLAIM_IDLE_MS
})

const worker = new BaseWorker({
  source,
  db: { host: PGHOST_MAIN, port: PGPORT_MAIN, user: PGUSER, password: PGPASSWORD, database: PGDATABASE },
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
