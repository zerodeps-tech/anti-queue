/**
 * @param {number[]} values
 * @param {number} percent
 * @returns {number}
 */
export function percentile(values, percent) {
  if (!values.length) {
    return 0
  }

  const sorted = values.slice().sort((x, y) => x - y)
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil(percent * sorted.length)))

  return sorted[rank - 1]
}

/**
 * @param {number[]} arr
 * @returns {{p99: number, p95: number, p90: number, p50: number}}
 */
export function pctSummary(arr) {
  return {
    p99: percentile(arr, 0.99),
    p95: percentile(arr, 0.95),
    p90: percentile(arr, 0.9),
    p50: percentile(arr, 0.5)
  }
}

/**
 * @param {number[]} arr
 * @returns {number}
 */
export function min(arr) {
  if (!Array.isArray(arr) || arr.length === 0) {
    return 0
  }

  let min = arr[0]

  for (let i = 1; i < arr.length; i++) {
    const val = arr[i]

    if (val < min) {
      min = val
    }
  }

  return min
}

/**
 * @param {number[]} arr
 * @returns {number}
 */
export function max(arr) {
  if (!Array.isArray(arr) || arr.length === 0) {
    return 0
  }

  let max = arr[0]

  for (let i = 1; i < arr.length; i++) {
    const val = arr[i]

    if (val > max) {
      max = val
    }
  }

  return max
}

export const maxSafe = (arr) => max(arr)
export const minSafe = (arr) => min(arr)

/**
 * @param {string|number} v
 * @returns {null|number}
 */
export function num(v) {
  const x = Number(v)

  return Number.isFinite(x) ? x : null
}

/**
 * @param {any} val
 * @returns {boolean}
 */
export function fin(val) {
  return Number.isFinite(val)
}

/**
 * @param {number[]} arr
 * @returns {number}
 */
export function sum(arr) {
  return arr.reduce((s, x) => s + x, 0)
}

/**
 * @param {number[]} arr
 * @returns {number}
 */
export function avg(arr) {
  return arr.length ? sum(arr) / arr.length : NaN
}

/**
 * @param {number[]} arr
 * @returns {number}
 */
export function variance(arr) {
  if (arr.length < 2) {
    return 0
  }

  const mean = avg(arr)

  return arr.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / (arr.length - 1)
}

/**
 * @param {number} sum
 * @param {number} cnt
 * @returns {NaN | number}
 */
export function avgSafe(sum, cnt) {
  return cnt ? sum / cnt : NaN
}

/**
 * @param {number} num
 * @param {number} [digits]
 * @returns {string}
 */
export function fix(num, digits = 6) {
  return fin(num) ? +num.toFixed(digits) : ''
}

/**
 * @param {number} cur
 * @param {number} prev
 * @returns {number}
 */
export function posDelta(cur, prev) {
  if (!fin(cur) || !fin(prev)) {
    return 0
  }

  const d = cur - prev

  return d >= 0 ? d : 0
}
