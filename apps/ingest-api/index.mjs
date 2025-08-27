import pg from 'pg'
import { jsonSink, now, nowNS, since } from '../../utils/metrics.mjs'
import { startApi } from '../../utils/http.mjs'
import { log } from '../../utils/logger.mjs'

const { API_PORT = 8080, PGHOST_INGEST, PGPORT_INGEST, PGUSER, PGPASSWORD, PGDATABASE } = process.env

const pool = new pg.Pool({
  host: PGHOST_INGEST,
  port: parseInt(PGPORT_INGEST),
  user: PGUSER,
  password: PGPASSWORD,
  database: PGDATABASE,
  max: 10
})

const writeDurable = jsonSink('/data/logs/ingest_durable.json')

/**
 * @param {object} task
 */
async function handler(task) {
  const t0 = nowNS()

  await pool.query(
    `insert into tasks_ingest(id, payload, created_at)
     values ($1, $2::jsonb, to_timestamp($3 / 1000.0)) on conflict (id) do nothing`,
    [task.id, JSON.stringify(task.payload), Date.now()]
  )

  writeDurable({
    ts: now(),
    time: since(t0)
  })
}

startApi({ port: parseInt(API_PORT), handler, metricsPath: '/data/logs/ingest_api_latency.json' })
log('INGEST API ready')
