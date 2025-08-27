import WAL from '../../utils/wal.mjs'
import { nowNS, since } from '../../utils/metrics.mjs'

export class WalSource {
  constructor({ timeoutMs = 250, onMetrics = () => {}, ...walOptions }) {
    this.wal = new WAL(walOptions)

    this.type = 'wal'
    this.timeoutMs = timeoutMs
    this.onMetrics = typeof onMetrics === 'function' ? onMetrics : null
  }

  async init() {
    await this.wal.init()
  }

  /**
   * @param {object} param
   * @param {number} param.max
   * @param {number} param.timeoutMs
   * @returns {Promise<{items: any[], context: object}>}
   */
  async fetch({ max, timeoutMs }) {
    const t0 = nowNS()
    const res = await this.wal.getBatch({ max, timeoutMs: timeoutMs ?? this.timeoutMs })

    if (this.onMetrics && res.items.length) {
      this.onMetrics({ kind: 'fetch', n: res.items.length, ms: since(t0) })
    }

    return res
  }

  /**
   * @param {object} ctx
   * @param {any[]} items
   * @returns {Promise<void>}
   */
  async ack(ctx, items) {
    const t0 = nowNS()

    await this.wal.ack(ctx)

    if (this.onMetrics) {
      this.onMetrics({ kind: 'ack', n: items?.length ?? 0, ms: since(t0) })
    }
  }

  /**
   * @returns {Promise<number>}
   */
  async backlogSize() {
    return this.wal.backlogSize()
  }

  /**
   * @returns {Promise<number>}
   */
  async totalInFlightRecords() {
    return this.wal.totalInFlightRecords()
  }

  async close() {
    await this.wal.close()
  }
}
