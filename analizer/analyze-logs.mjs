import path from 'node:path'
import fs from 'node:fs'
import { readDirSafe } from '../utils/fs.mjs'
import { OsMetricsReader } from './os-metrics-reader.mjs'
import { ServiceLogsReader } from './service-logs-reader.mjs'
import { logResult, makeTable, mdResult } from './view-result.mjs'

const TYPES = ['wal', 'ingest', 'rabbit', 'valkey']
const root = path.resolve('./artifacts')
const runList = await readDirSafe(root)

for (const file of runList) {
  const runPath = path.join(root, file)
  const result = {}

  if (fs.statSync(runPath).isDirectory() && /^rps/.test(file)) {
    const runList = await readDirSafe(runPath)

    for (const service of runList.filter((s) => TYPES.includes(s))) {
      const logsPath = path.join(runPath, service, 'logs')
      const osPath = path.join(logsPath, 'os_metrics.json')
      const csvDir = path.join(runPath, `/parsed/${service}/`)

      const osReader = new OsMetricsReader({ csvDir })

      const os = await osReader.analyzeFile(osPath)

      const logsReader = new ServiceLogsReader({ csvDir })

      const logs = await logsReader.analyzeAll({
        backlog: path.join(logsPath, `/${service}_backlog.json`),
        tDurable: path.join(logsPath, `/${service}_durable.json`),
        committed: path.join(logsPath, `/${service}_committed.json`),
        load: path.join(logsPath, '/load_autocannon.json'),
        bdCount: path.join(logsPath, `/${service}_bd_count.json`),
        apiLatency: path.join(logsPath, `/${service}_api_latency.json`)
      })

      const report = {
        ...logs,
        os
      }

      fs.writeFileSync(path.join(runPath, 'parsed', `${service}-report.json`), JSON.stringify(report, null, 2))
      result[service] = report
    }

    fs.writeFileSync(path.join(runPath, `report.json`), JSON.stringify(result, null, 2))
    // Save aggregated comparison JSON
    const table = makeTable(result)
    const outPath = path.join(runPath, `compare.json`)

    fs.writeFileSync(outPath, JSON.stringify(table, null, 2))
    console.log(`\nComparison JSON saved to ${outPath}`)

    logResult(runPath, table)
    mdResult(runPath, table)
  }
}
