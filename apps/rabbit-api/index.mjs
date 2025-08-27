import { jsonSink, now, nowNS, since } from '../../utils/metrics.mjs'
import { startApi } from '../../utils/http.mjs'
import { log } from '../../utils/logger.mjs'
import amqplib from 'amqplib'

const { API_PORT = 8080, RABBIT_URL, RABBIT_QUEUE } = process.env
const writeDurable = jsonSink('/data/logs/rabbit_durable.json')

const queue = await amqplib.connect(RABBIT_URL.replace(/"/g, ''))
const channel = await queue.createConfirmChannel()

await channel.assertQueue(RABBIT_QUEUE, { durable: true })

/**
 *
 * @param {object} task
 */
async function handler(task) {
  const t0 = nowNS()

  const record = task && task.created_at != null ? task : { ...(task || {}), created_at: Date.now() }

  channel.sendToQueue(RABBIT_QUEUE, Buffer.from(JSON.stringify(record), 'utf8'), {
    mandatory: true,
    persistent: true
  })

  await channel.waitForConfirms()

  writeDurable({
    ts: now(),
    time: since(t0)
  })
}

startApi({ port: parseInt(API_PORT), handler, metricsPath: '/data/logs/rabbit_api_latency.json' })
log('RABBIT API ready')
