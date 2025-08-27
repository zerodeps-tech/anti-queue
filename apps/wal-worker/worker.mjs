import { WalSource } from './wal-src.mjs'
import { BaseWorker } from '../../utils/base-worker.mjs'
import { log } from '../../utils/logger.mjs'
import { jsonSink } from '../../utils/metrics.mjs'
import { num } from '../../utils/math.mjs'

const {
  PGHOST_MAIN,
  PGPORT_MAIN,
  PGUSER,
  PGPASSWORD,
  PGDATABASE,

  WAL_DIR = '/data/wal',
  MODE = 'fast'
} = process.env

const BATCH_SIZE = num(process.env.BATCH_SIZE) || 200
const CONCURRENCY = num(process.env.CONCURRENCY) || 15

const writeCommitted = jsonSink('/data/logs/wal_committed.json')
const writeBacklog = jsonSink('/data/logs/wal_backlog.json')
const writeDBCount = jsonSink('/data/logs/wal_bd_count.json')

const worker = new BaseWorker({
  source: new WalSource({
    dir: WAL_DIR,
    baseName: 'tasks',
    ext: 'seg',
    mode: 'json',
    forceRepair: true
  }),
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
