import { createWriteStream } from 'fs'
import { ensureDIRSync } from './fs.mjs'

/**
 * @param {string} path
 * @returns {(object)=> void}
 */
export function jsonSink(path) {
  ensureDIRSync(path)

  const ws = createWriteStream(path, { flags: 'a' })

  return (obj) => {
    if (!obj.ts) {
      obj.ts = Number(now())
    }

    if (typeof obj.ts === 'bigint') {
      obj.ts = Number(obj.ts)
    }

    ws.write(JSON.stringify(obj) + '\n')
  }
}

/**
 * @returns {bigint}
 */
export function nowNS() {
  return process.hrtime.bigint()
}

/**
 * @returns {number}
 */
export function now() {
  return Date.now()
}

/**
 * @param {bigint} t0
 * @returns {number}
 */
export function since(t0) {
  return Number((process.hrtime.bigint() - t0) / 1000000n)
}
