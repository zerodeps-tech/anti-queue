import { summarizeService } from './summarize-service.mjs'
import path from 'node:path'
import fs from 'node:fs'
import { fix } from '../utils/math.mjs'

/**
 * @param {object[]} table
 * @param {string} key
 * @param {string[]} fields
 * @returns {object[]}
 */
function flattenContainers(table, key, fields) {
  return table
    .flatMap((row) =>
      Array.isArray(row[key])
        ? row[key].map((c) => {
            const base = { service: row.service, container: c.container ?? c.name ?? c.id ?? 'unknown' }

            for (const f of fields) {
              const val = c[f]

              base[f] = typeof val === 'number' ? fix(val, 3) : val
            }

            return base
          })
        : []
    )
    .sort((a, b) => b[fields[0]] - a[fields[0]])
}

/**
 * @param {object[]} table
 * @param {string[]} keys
 * @returns {object}
 */
function view(table, keys) {
  return table.map((row) =>
    keys.reduce((acc, k) => {
      acc.service = row.service
      acc[k] = row[k]
      return acc
    }, {})
  )
}

/**
 * @param {object[]} rows
 * @param {string[]} cols
 * @returns {string}
 */
function mdTable(rows, cols) {
  if (!rows.length) {
    return ''
  }

  const header = `| Service | ${cols.join(' | ')} |`
  const sep = `|---|${cols.map(() => '---').join('|')}|`
  const body = rows.map((r) => `| ${r.service} | ${cols.map((c) => r[c] ?? '').join(' | ')} |`).join('\n')

  return [header, sep, body].join('\n')
}

/**
 * @param {object} result
 * @returns {object[]}
 */
export function makeTable(result) {
  return Object.entries(result)
    .map(([name, rep]) => summarizeService(name, rep))
    .map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'number' ? fix(v, 3) : v])))
}

/**
 * @param {string} runPath
 * @param {object[]} table
 */
export function logResult(runPath, table) {
  console.log('\n=== QUEUE Benchmark — SLA (p99 API ≤ 50 ms) ===')
  console.table(view(table, ['apiP99ms', 'apiAvgMs', 'apiMaxMs', 'slaOK']))

  console.log('\n=== Durable Ingestion Latency (ms) ===')
  console.table(view(table, ['durableP99ms', 'durableAvgMs', 'durableMaxMs']))

  console.log('\n=== Commit to Main DB ===')
  console.table(view(table, ['commitP99Ms', 'commitAvgMs', 'commitMaxMs', 'commitRpsAvg', 'commitRowsTotal']))

  console.log('\n=== Backlog Dynamics ===')
  console.table(
    view(table, ['backlogMax', 'backlogStartS', 'backlogPeakS', 'backlogZeroS', 'growthRateItemsS', 'drainRateItemsS'])
  )

  console.log('\n=== Backlog Extra Timings & AUC ===')
  console.table(
    view(table, [
      'timeToPeakS',
      'timeToHalfPeakS',
      'timeToDrainS',
      'lowWatermarkS',
      'timeToLowWatermarkS',
      'backlogAUCItemsXS',
      'backlogDelayPeakS'
    ])
  )

  console.log('\n=== Load Results (autocannon) ===')
  console.table(view(table, ['loadResultsTotal']))

  console.log('\n=== Efficiency & Normalization ===')
  console.table(view(table, ['drainEfficiency', 'backlogPeakPer10k', 'backlogAUCPer10k']))

  console.log('\n=== Tail Indices (p99/p50) ===')
  console.table(
    view(table, ['apiP50ms', 'apiTailIndex', 'durableP50ms', 'durableTailIndex', 'commitP50ms', 'commitTailIndex'])
  )

  console.log('\n=== Commit RPS Stability ===')
  console.table(view(table, ['commitRpsAvg', 'commitRPSMin', 'commitRPSMax', 'commitRPSCV']))

  console.log('\n=== Containers — Network ===')
  const net = flattenContainers(table, 'netByContainer', ['rxMB', 'txMB', 'rxMBs', 'txMBs'])

  console.table(net)

  console.log('\n=== Containers — Top CPU ===')
  const topCpu = flattenContainers(table, 'containersTopCpu', ['cpuAvg', 'cpuMax', 'p95', 'p99'])

  console.table(topCpu)

  console.log('\n=== Containers — Top Memory ===')
  const topMem = flattenContainers(table, 'containersTopMem', ['memAvg', 'memMax', 'p95', 'p99'])

  console.table(topMem)

  console.log('\nSummary:')
  for (const r of table) {
    console.log(
      `- ${r.service}: SLA=${r.slaOK ? 'OK' : 'FAIL'}, peak=${r.backlogMax}, time_to_peak=${r.timeToPeakS}s, drain≈${r.drainRateItemsS}/s, time_to_low≈${r.timeToLowWatermarkS}s`
    )
  }
}

/**
 * @param {string} runPath
 * @param {object[]} table
 */
export function mdResult(runPath, table) {
  let md = `# Benchmark Report\n\n`

  md += `## SLA (p99 API ≤ 50ms)\n${mdTable(view(table, ['apiP99ms', 'apiAvgMs', 'apiMaxMs', 'slaOK']), ['apiP99ms', 'apiAvgMs', 'apiMaxMs', 'slaOK'])}\n\n`

  md += `## Durable Ingestion Latency (ms)\n${mdTable(view(table, ['durableP99ms', 'durableAvgMs', 'durableMaxMs']), ['durableP99ms', 'durableAvgMs', 'durableMaxMs'])}\n\n`

  md += `## Commit to Main DB\n${mdTable(view(table, ['commitP99Ms', 'commitAvgMs', 'commitMaxMs', 'commitRpsAvg', 'commitRowsTotal']), ['commitP99Ms', 'commitAvgMs', 'commitMaxMs', 'commitRpsAvg', 'commitRowsTotal'])}\n\n`

  md += `## Backlog Dynamics\n${mdTable(view(table, ['backlogMax', 'backlogStartS', 'backlogPeakS', 'backlogZeroS', 'growthRateItemsS', 'drainRateItemsS']), ['backlogMax', 'backlogStartS', 'backlogPeakS', 'backlogZeroS', 'growthRateItemsS', 'drainRateItemsS'])}\n\n`

  md += `## Backlog Extra Timings & AUC\n${mdTable(view(table, ['timeToPeakS', 'timeToHalfPeakS', 'timeToDrainS', 'lowWatermarkS', 'timeToLowWatermarkS', 'backlogAUCItemsXS', 'backlogDelayPeakS']), ['timeToPeakS', 'timeToHalfPeakS', 'timeToDrainS', 'lowWatermarkS', 'timeToLowWatermarkS', 'backlogAUCItemsXS', 'backlogDelayPeakS'])}\n\n`

  md += `## Load Results (autocannon)\n${mdTable(view(table, ['loadResultsTotal']), ['loadResultsTotal'])}\n\n`

  md += `## Efficiency & Normalization\n${mdTable(view(table, ['drainEfficiency', 'backlogPeakPer10k', 'backlogAUCPer10k']), ['drainEfficiency', 'backlogPeakPer10k', 'backlogAUCPer10k'])}\n\n`

  md += `## Tail Indices (p99/p50)\n${mdTable(view(table, ['apiP50ms', 'apiTailIndex', 'durableP50ms', 'durableTailIndex', 'commitP50ms', 'commitTailIndex']), ['apiP50ms', 'apiTailIndex', 'durableP50ms', 'durableTailIndex', 'commitP50ms', 'commitTailIndex'])}\n\n`

  md += `## Commit RPS Stability\n${mdTable(view(table, ['commitRpsAvg', 'commitRPSMin', 'commitRPSMax', 'commitRPSCV']), ['commitRpsAvg', 'commitRPSMin', 'commitRPSMax', 'commitRPSCV'])}\n\n`

  const net = flattenContainers(table, 'netByContainer', ['rxMB', 'txMB', 'rxMBs', 'txMBs'])

  if (net.length) {
    md += `## Containers — Network\n${mdTable(net, ['container', 'rxMB', 'txMB', 'rxMBs', 'txMBs'])}\n\n`
  }

  const topCpu = flattenContainers(table, 'containersTopCpu', ['cpuAvg', 'cpuMax', 'p95', 'p99'])

  if (topCpu.length) {
    md += `## Containers — Top CPU\n${mdTable(topCpu, ['container', 'cpuAvg', 'cpuMax', 'p95', 'p99'])}\n\n`
  }

  const topMem = flattenContainers(table, 'containersTopMem', ['memAvg', 'memMax', 'p95', 'p99'])

  if (topMem.length) {
    md += `## Containers — Top Memory\n${mdTable(topMem, ['container', 'memAvg', 'memMax', 'p95', 'p99'])}\n\n`
  }

  md += `## Summary\n`
  for (const r of table) {
    md += `- **${r.service}**: SLA=${r.slaOK ? 'ok' : 'bad'}, peak=${r.backlogMax}, time_to_peak=${r.timeToPeakS}s, drain≈${r.drainRateItemsS}/s, time_to_low≈${r.timeToLowWatermarkS}s\n`
  }

  const mdPath = path.join(runPath, `compare.md`)

  fs.writeFileSync(mdPath, md)
  console.log(`Markdown report saved to ${mdPath}`)
}
