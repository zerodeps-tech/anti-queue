import http from 'node:http'
import { err, log } from './logger.mjs'
import { jsonSink, now, nowNS, since } from './metrics.mjs'

/**
 * @param {object} params
 * @param {number} params.port
 * @param {(object) => Promise<any> } params.handler
 * @param {string} params.metricsPath
 * @returns {Server}
 */
export function startApi({ port, handler, metricsPath }) {
  const write = jsonSink(metricsPath)

  const server = http.createServer(async (req, res) => {
    const t0 = nowNS()

    try {
      if (req.method === 'POST' && req.url === '/tasks') {
        let body = ''

        for await (const chunk of req) {
          body += chunk
        }

        const task = JSON.parse(body)

        await handler(task)

        res.statusCode = 202
        res.end('OK')

        write({ ts: now(), time: since(t0), code: 202 })
      } else {
        res.statusCode = 404
        res.end()

        write({ ts: now(), time: since(t0), code: 404 })
      }
    } catch (e) {
      err('api error', e)

      res.statusCode = 500
      res.end()

      write({ ts: now(), time: since(t0), code: 500 })
    }
  })

  server.listen(port, () => log(`api listening on :${port}`))
  return server
}
