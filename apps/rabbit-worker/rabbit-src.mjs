import amqplib from 'amqplib'
import delay from '../../utils/delay.mjs'
import crypto from 'node:crypto'

export class RabbitSource {
  #conn = null
  #ch = null
  #buf = []
  #consumerTag = null

  /**
   * @param {object} cfg
   * @param {string} cfg.url
   * @param {string} cfg.queue
   * @param {number} cfg.prefetch
   */
  constructor({ url, queue, prefetch }) {
    this.url = url.replace(/"/g, '')
    this.queue = queue
    this.prefetch = prefetch
  }

  async init() {
    this.#conn = await amqplib.connect(this.url)
    this.#ch = await this.#conn.createConfirmChannel()

    await this.#ch.assertQueue(this.queue, { durable: true })
    await this.#ch.prefetch(this.prefetch)

    const { consumerTag } = await this.#ch.consume(
      this.queue,
      (msg) => {
        if (msg) {
          this.#buf.push(msg)
        }
      },
      { noAck: false }
    )

    this.#consumerTag = consumerTag
  }

  async fetch({ max, timeoutMs }) {
    const start = Date.now()

    while (this.#buf.length === 0 && Date.now() - start < timeoutMs) {
      await delay(10)
    }

    const msgs = this.#buf.splice(0, Math.min(this.#buf.length, max))

    const items = msgs.map((m) => {
      const row = JSON.parse(m.content.toString())

      return {
        id: row.id ?? crypto.randomUUID(),
        payload: row.payload ?? row,
        created_at: row.created_at ?? row.createdAt
      }
    })

    return { items, context: { msgs } }
  }

  /**
   * @returns {Promise<number>}
   */
  async backlogSize() {
    const res = await this.#ch.checkQueue(this.queue)

    return res.messageCount
  }

  /**
   * @param {object|null} ctx
   */
  async ack(ctx) {
    for (const m of ctx?.msgs ?? []) {
      this.#ch.ack(m)
    }
  }

  /**
   * @param {object|null} ctx
   */
  async nack(ctx) {
    for (const m of ctx?.msgs ?? []) {
      this.#ch.nack(m, false, true)
    }
  }

  async close() {
    try {
      if (this.#consumerTag) {
        await this.#ch.cancel(this.#consumerTag)
      }
    } catch {
      //
    }

    try {
      await this.#conn?.close()
    } catch {
      //
    }
  }
}
