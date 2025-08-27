import pg from 'pg'
import crypto from 'node:crypto'
import delay from '../../utils/delay.mjs'
import { err } from '../../utils/logger.mjs'

export class IngestSource {
  /**
   * @param {object} cfg
   * @param {PGConf} cfg.db
   * @param {number} cfg.leaseMs
   */
  constructor({ db, leaseMs }) {
    this.pgIngest = new pg.Pool({
      host: db.host,
      port: db.port,
      user: db.user,
      password: db.password,
      database: db.database,
      max: 8,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000
    })

    this.leaseMs = Math.max(10_000, leaseMs ?? 120_000)
  }

  async init() {}

  /**
   * @param {number} max
   * @returns {Promise<{rows: object[], leaseToken: string}>}
   */
  async #takeBatch(max) {
    const client = await this.pgIngest.connect()
    const leaseToken = crypto.randomUUID()

    try {
      await client.query('begin')
      await client.query(`set local statement_timeout = '120s'`)
      await client.query(`set local lock_timeout = '2s'`)

      const res = await client.query(
        `
        with picked as (
          select id
          from tasks_ingest
          where leased_until is null or leased_until < now()
          order by created_at
          limit $1
          for update skip locked
        )
        update tasks_ingest t
        set leased_until = now() + ($2::text || ' milliseconds')::interval, lease_token = $3,attempts = coalesce(t.attempts, 0) + 1
        from picked p
        where t.id = p.id
        returning t.id, t.payload, t.created_at, t.lease_token
      `,
        [max, this.leaseMs, leaseToken]
      )

      await client.query('commit')
      return { rows: res.rows, leaseToken }
    } catch (e) {
      try {
        await client.query('rollback')
      } catch {
        //
      }

      err('[takeBatch] error', { message: e?.message, code: e?.code })
      throw e
    } finally {
      client.release()
    }
  }

  /**
   * @param {object} param
   * @param {number} param.max
   * @param {number} param.timeoutMs
   * @returns {Promise<SourceBatch >}
   */
  async fetch({ max, timeoutMs = 1000 }) {
    const { rows, leaseToken } = await this.#takeBatch(max)

    const items = rows.map((r) => ({
      id: r.id,
      payload: r.payload,
      created_at: r.created_at
    }))

    if (!items.length) {
      await delay(timeoutMs)
    }

    return { items, context: { ids: rows.map((r) => r.id), leaseToken } }
  }

  /**
   * @param {object|null} ctx
   */
  async ack(ctx) {
    if (!ctx?.ids?.length) {
      return
    }

    const client = await this.pgIngest.connect()

    try {
      await client.query('begin')
      await client.query(`set local statement_timeout = '120s'`)
      await client.query(`set local lock_timeout = '2s'`)

      await client.query(`delete from tasks_ingest where id = any($1::text[]) and lease_token = $2`, [
        ctx.ids,
        ctx.leaseToken
      ])

      await client.query('commit')
    } catch (e) {
      try {
        await client.query('rollback')
      } catch {
        //
      }

      err('[ackBatch] error', { message: e?.message, code: e?.code })
      throw e
    } finally {
      client.release()
    }
  }

  /**
   * @returns {Promise<number>}
   */
  async backlogSize() {
    const res = await this.pgIngest.query('select count(*)::int as count from tasks_ingest')

    return res.rows[0].count
  }

  async close() {
    try {
      await this.pgIngest.end()
    } catch {
      //
    }
  }
}
