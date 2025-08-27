import { createClient } from '@valkey/client'
import { log } from '../../utils/logger.mjs'
import delay from '../../utils/delay.mjs'

export default class ValkeySource {
  /** @type {import('@valkey/client').ValkeyClient} */
  #client = null

  /**
   * @param {object} cfg
   * @param {string} cfg.url
   * @param {string} cfg.stream
   * @param {string} cfg.group
   * @param {string} cfg.consumer
   * @param {number} cfg.blockMs
   * @param {number} cfg.claimIdleMs
   */
  constructor({ url, stream, group, consumer, blockMs = 0, claimIdleMs = 30 * 1000 }) {
    this.url = url
    this.stream = stream
    this.group = group
    this.consumer = consumer
    this.blockMs = blockMs
    this.claimIdleMs = claimIdleMs

    log(`VALKEY SRC:`, {
      stream: this.stream,
      group: this.group,
      consumer: this.consumer,
      blockMs: this.blockMs,
      claimIdleMs: this.claimIdleMs
    })
  }

  /**
   * @param {object} [opts]
   * @param {number} [opts.timeoutMs]
   * @param {number} [opts.pollMs]
   * @returns {Promise<void>}
   */
  async waitForValkeyReady({ timeoutMs = 60_000, pollMs = 500 } = {}) {
    const start = Date.now()

    while (true) {
      try {
        const info = await this.#client.sendCommand(['INFO', 'persistence'])
        const loading = /loading:(\d)/.exec(info)?.[1] === '1'
        const eta = /loading_eta_seconds:(\d+)/.exec(info)?.[1]

        if (!loading) {
          return
        }

        if (Date.now() - start > timeoutMs) {
          // noinspection ExceptionCaughtLocallyJS
          throw new Error(`Valkey still loading after ${timeoutMs}ms (eta ~${eta ?? '?'}s)`)
        }
      } catch (e) {
        if (Date.now() - start > timeoutMs) {
          throw e
        }
      }

      await delay(pollMs)
    }
  }

  async init() {
    this.#client = createClient({ url: this.url })
    await this.#client.connect()
    await this.waitForValkeyReady()

    try {
      await this.#client.sendCommand(['XGROUP', 'CREATE', this.stream, this.group, '0', 'MKSTREAM'])
    } catch (e) {
      if (!e.message.includes('BUSYGROUP')) {
        throw e
      }
    }
  }

  /**
   * @param {Array}  reply
   * @returns {any[]}
   */
  getMsgList(reply) {
    const out = []

    //  XAUTOCLAIM: [nextId, [ [id, [fields...]], ... ], ...]
    if (Array.isArray(reply) && Array.isArray(reply[1]) && typeof reply[0] === 'string') {
      for (const e of reply[1]) {
        const id = e?.[0]
        const rec = Array.isArray(e?.[1]) ? e[1] : []
        const fields = {}

        for (let i = 0; i < rec.length; i += 2) {
          fields[rec[i]] = rec[i + 1]
        }

        out.push({ id, fields })
      }

      return out
    }

    // XREADGROUP: [ [streamName, [ [id, [fields...]], ... ]] , ... ]
    for (const s of Array.isArray(reply) ? reply : []) {
      const entries = Array.isArray(s?.[1]) ? s[1] : []

      for (const e of entries) {
        const id = e?.[0]
        const rec = Array.isArray(e?.[1]) ? e[1] : []
        const fields = {}

        for (let i = 0; i < rec.length; i += 2) {
          fields[rec[i]] = rec[i + 1]
        }

        out.push({ id, fields })
      }
    }

    return out
  }

  /**
   * @param {object} param
   * @param {number} param.max
   * @returns {Promise<SourceBatch >}
   */
  async fetch({ max }) {
    const read = await this.#client.sendCommand([
      'XREADGROUP',
      'GROUP',
      this.group,
      this.consumer,
      'COUNT',
      max.toString(),
      'BLOCK',
      this.blockMs.toString(),
      'STREAMS',
      this.stream,
      '>'
    ])

    const msgs = []

    if (read?.length) {
      msgs.push(...this.getMsgList(read))
    }

    if (msgs.length < max) {
      const remain = max - msgs.length
      const res = await this.#client.sendCommand([
        'XAUTOCLAIM',
        this.stream,
        this.group,
        this.consumer,
        this.claimIdleMs.toString(),
        '0-0',
        'COUNT',
        remain.toString()
      ])

      const claimed = res?.length ? this.getMsgList(res) : []

      if (claimed.length) {
        msgs.push(...claimed)
      }
    }

    const items = msgs.map(({ id, fields }) => {
      const payload = JSON.parse(fields?.payload ?? '{}')
      const created_at = parseInt(fields?.ts ?? Date.now())
      const itemId = (fields?.id ?? payload?.id ?? id).toString()

      return { id: itemId, payload, created_at }
    })

    return { items, context: { ids: msgs.map((m) => m.id) } }
  }

  /**
   * @returns {Promise<number>}
   */
  async backlogSize() {
    return parseInt((await this.#client.sendCommand(['XINFO', 'STREAM', this.stream]))[1])
  }

  /**
   * @returns {Promise<number>}
   */
  async streamLen() {
    try {
      const len = await this.#client.sendCommand(['XLEN', this.stream])

      return parseInt(len ?? 0, 10)
    } catch {
      return 0
    }
  }

  /**
   * @param {object|null} ctx
   */
  async ack(ctx) {
    const ids = ctx?.ids ?? []

    if (ids.length) {
      await this.#client.sendCommand(['XACK', this.stream, this.group, ...ids])
      await this.#client.sendCommand(['XDEL', this.stream, ...ids])
    }
  }

  async close() {
    try {
      await this.#client?.quit()
    } catch {
      //
    }
  }
}
