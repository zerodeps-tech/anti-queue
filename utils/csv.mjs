import fs from 'node:fs'
import path from 'node:path'
import { ensureDIRSync } from './fs.mjs'

/**
 *
 * @param {string} outDir
 * @param {string} file
 * @param {string[]} headers
 * @param {object[]} rows
 */
export function writeCSV(outDir, file, headers, rows) {
  const enc = (v) => String(v).replaceAll('"', '""')

  ensureDIRSync(outDir)

  const body = rows
    .map((r) =>
      r
        .map((x) => (x === '' || x === null || typeof x === 'undefined' ? '' : enc(x)))
        .map((x) => `"${x}"`)
        .join(',')
    )
    .join('\n')

  fs.writeFileSync(path.join(outDir, file), headers.join(',') + '\n' + body + '\n', 'utf8')
}
