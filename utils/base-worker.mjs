/**
 * @typedef {object} PGConf
 * @property {string} host
 * @property {string} port
 * @property {string} user
 * @property {string} password
 * @property {string} database
 */

/**
 * @typedef {object} SourceBatch
 * @property {object[]} items
 * @property {any} [context]
 */

/**
 * @typedef {object} Source
 * @property {'wal'|'ingest'|'rabbit'|'valkey'} type
 * @property {() => Promise<void>} init
 * @property {(opts:{max:number, timeoutMs:number}) => Promise<SourceBatch>} fetch
 * @property {(ctx:any, items:SourceBatch['items']) => Promise<void>} ack
 * @property {(ctx:any, items:SourceBatch['items']) => Promise<void>} [nack]
 * @property {() => Promise<number>} [backlogSize]
 * @property {() => Promise<void>} close
 */

import pg from 'pg'
import AsyncPool from './async-pool.mjs'
import { now, nowNS, since } from './metrics.mjs'
import { err, log } from './logger.mjs'

/**
 */
export class BaseWorker {
  #stopping = false

  #interval = null
  #intervalBacklog = null
  #intervalBDCount = null

  #prevBacklog = null
  #prevBDCount = null

  /**
   * @param {object} param
   * @param {Source} param.source
   * @param {PGConf} param.db
   * @param {number} param.batchSize
   * @param {number} param.concurrency
   * @param {number} [param.flushMs]
   * @param {(string) => void} [param.writeCommitted]
   * @param {(string) => void} [param.writeBacklog]
   * @param {(string) => void} [param.writeDBCount]
   * @param {'fast'|'strict'} [param.mode]
   */
  constructor({
    source,
    db,
    batchSize,
    concurrency,
    flushMs = 250,
    mode = 'fast',
    writeCommitted,
    writeBacklog,
    writeDBCount
  }) {
    this.source = source

    this.batchSize = batchSize
    this.concurrency = concurrency
    this.flushMs = flushMs

    this.isFast = mode === 'fast'

    this.pool = new pg.Pool({
      host: db.host,
      port: db.port,
      user: db.user,
      password: db.password,
      database: db.database,
      max: this.isFast ? Math.max(10, this.concurrency + 1) : 2,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000
    })

    this.asyncPool = new AsyncPool(this.isFast ? this.concurrency : 1)

    this.writeCommitted = typeof writeCommitted === 'function' ? writeCommitted : () => {}

    this.writeBacklog = typeof writeBacklog === 'function' ? writeBacklog : () => {}

    this.writeDBCount = typeof writeDBCount === 'function' ? writeDBCount : () => {}

    this.running = false

    console.log(`Starting worker concurrency: ${this.concurrency}, batchSize: ${this.batchSize}`)
  }

  async #pollBacklog() {
    if (typeof this.source.backlogSize !== 'function') {
      return
    }

    try {
      const n = await this.source.backlogSize()

      if (Number.isFinite(n) && this.#prevBacklog !== n) {
        this.#prevBacklog = n
        this.writeBacklog({
          ts: now(),
          backlog: n,
          queue: this.asyncPool.queue.length,
          running: this.asyncPool.running,
          max: this.asyncPool.max
        })
      }
    } catch (e) {
      err('[backlog poll] error', { message: e?.message })
    }
  }

  async #pollDBCount() {
    try {
      const res = await this.pool.query('select count(*)::int as count from tasks_main')

      const count = res.rows[0].count

      if (Number.isFinite(count) && this.#prevBDCount !== count) {
        this.#prevBDCount = count
        this.writeDBCount({
          ts: now(),
          records: count
        })
      }
    } catch (e) {
      err('[db count poll] error', { message: e?.message })
    }
  }

  /**
   * @param {object[]} rows
   * @returns {object}
   */
  toInsertValues(rows) {
    const values = []
    const params = []
    let i = 1

    for (const row of rows) {
      const createdAt = row.created_at ?? row.createdAt
      let createdExpr

      if (typeof createdAt === 'number') {
        createdExpr = `to_timestamp($${i++}::double precision / 1000.0)`
        params.push(createdAt)
      } else if (createdAt instanceof Date) {
        createdExpr = `$${i++}::timestamptz`
        params.push(createdAt.toISOString())
      } else if (createdAt) {
        createdExpr = `$${i++}::timestamptz`
        params.push(createdAt)
      } else {
        createdExpr = 'now()'
      }

      values.push(`($${i++}, $${i++}::jsonb, ${createdExpr})`)
      params.push(row.id, JSON.stringify(row.payload ?? row))
    }

    return {
      text: `insert into tasks_main (id, payload, created_at) values ${values.join(',')} on conflict (id) do nothing`,
      params
    }
  }

  /**
   * @param {object[]} rows
   * @returns {Promise<void>}
   */
  async upsertBatch(rows) {
    const t0 = nowNS()
    const client = await this.pool.connect()

    try {
      await client.query('begin')
      await client.query(`set local statement_timeout = '120s'`)
      await client.query(`set local lock_timeout = '2s'`)

      const { text, params } = this.toInsertValues(rows)

      await client.query(text, params)

      await client.query('commit')

      this.writeCommitted({
        ts: now(),
        rows: rows.length,
        duration: since(t0)
      })
    } catch (e) {
      try {
        await client.query('rollback')
      } catch {
        //
      }

      err('[upsertBatch] error', { message: e?.message, code: e?.code })
      throw e
    } finally {
      client.release()
    }
  }

  async processOnce() {
    if (this.#stopping || this.asyncPool.full) {
      return
    }

    const { items, context } = await this.source.fetch({
      max: this.batchSize,
      timeoutMs: this.flushMs
    })

    if (!items?.length) {
      if (context?.deleteOnAck) {
        try {
          await this.source.ack(context, [])
        } catch {
          //
        }
      }

      return
    }

    this.asyncPool
      .run(async () => {
        try {
          await this.upsertBatch(items)
          await this.source.ack(context, items)
        } catch (e) {
          await this.#pollBacklog()

          if (typeof this.source.nack === 'function') {
            try {
              await this.source.nack(context, items)
            } catch {
              //
            }
          }

          err('[processOnce] batch failed', { size: items.length, message: e?.message })
        }
      })
      .catch(() => {})
  }

  async start() {
    await this.source.init()
    log('WORKER starting...', {
      config: { batchSize: this.batchSize, concurrency: this.concurrency }
    })

    this.running = true

    this.#interval = setInterval(
      () => this.processOnce().catch((e) => err('loop error', { message: e?.message })),
      this.flushMs
    )

    this.#intervalBacklog = setInterval(() => this.#pollBacklog(), Math.max(1000, this.flushMs * 4))
    this.#intervalBDCount = setInterval(() => this.#pollDBCount(), Math.max(1000, this.flushMs * 4))
  }

  async stop() {
    if (!this.running) {
      return
    }

    this.#stopping = true

    await this.#pollDBCount()

    clearInterval(this.#intervalBacklog)
    clearInterval(this.#intervalBDCount)
    clearInterval(this.#interval)

    try {
      await this.asyncPool.drain()
    } catch {
      //
    }

    try {
      await this.source.close()
    } catch {
      //
    }

    try {
      await this.pool.end()
    } catch {
      //
    }

    this.running = false
  }
}
