import { fin, num } from './math.mjs'

/**
 * @param {number[]} arr
 * @param {number} any
 */
export function pushIfNum(arr, any) {
  const val = num(any)

  if (fin(val)) {
    arr.push(val)
  }
}

/**
 * @param {Map} map
 * @param {string} key
 * @param {Function} initFn
 * @returns {any}
 */
export function getMap(map, key, initFn) {
  if (!map.has(key)) {
    map.set(key, initFn())
  }

  return map.get(key)
}

/**
 * @param {Map} m
 * @param {number} n
 * @param {Function} mapFn
 * @returns {unknown[]}
 */
export function rankTop(m, n, mapFn) {
  const arr = [...m.entries()].map(([name, e]) => ({ name, ...e }))

  arr.sort((a, b) => b.sum / b.cnt - a.sum / a.cnt)

  return arr.slice(0, n).map(mapFn)
}

/**
 * @param {number} ts
 * @returns {string}
 */
export function iso(ts) {
  return new Date(ts).toISOString()
}

/**
 * @param {{tMin: number, tMax: number}}  bucket
 * @returns {{start_iso: string, end_iso: string, seconds: string }|null}
 */
export function timeRange(bucket) {
  if (fin(bucket.tMin) && fin(bucket.tMax)) {
    return {
      start_iso: iso(bucket.tMin),
      end_iso: iso(bucket.tMax),
      seconds: +((bucket.tMax - bucket.tMin) / 1000).toFixed(3)
    }
  } else {
    return null
  }
}

/**
 * @param {number} v
 * @returns {boolean}
 */
export function has(v) {
  return typeof v !== 'undefined' && v !== null
}

/**
 * @param {string|number} s
 * @returns {number}
 */
export function parseDurationMs(s) {
  if (s == null) {
    return 0
  }

  if (typeof s === 'number') {
    return Math.max(0, Math.floor(s))
  }

  const str = String(s).trim()

  if (str === '' || str === '0') {
    return 0
  }

  const m = str.match(/^(\d+)(ms|s|m|h)$/i)

  if (!m) {
    throw new Error(`Bad duration: ${s}`)
  }

  const n = Number(m[1])
  const u = m[2].toLowerCase()

  return u === 'ms' ? n : u === 's' ? n * 1000 : u === 'm' ? n * 60_000 : n * 3_600_000
}
