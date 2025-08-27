import path from 'node:path'
import { avg, avgSafe, fin, fix, max, maxSafe, min, num, pctSummary, percentile, sum } from '../utils/math.mjs'
import { getMap, parseDurationMs, pushIfNum } from '../utils/helpers.mjs'
import { streamJsonLines } from '../utils/fs.mjs'
import fs from 'node:fs'

/**
 * @param {number} bucketTs
 * @returns {object}
 */
function baseState(bucketTs) {
  return {
    tMin: Infinity,
    tMax: -Infinity,
    bucketTs,
    buckets: new Map(),
    rates: []
  }
}

/**
 * @param {object} state
 * @param {number} ts
 */
function bumpWindow(state, ts) {
  if (ts < state.tMin) {
    state.tMin = ts
  }

  if (ts > state.tMax) {
    state.tMax = ts
  }
}

/**
 * @param {object} state
 * @param {number} ts
 * @returns {object}
 */
function getBucket(state, ts) {
  if (!state.bucketTs) {
    return null
  }

  if (state.t0 == null) {
    state.t0 = ts
  }

  const id = Math.floor((ts - state.t0) / state.bucketTs)

  if (!state.buckets.has(id)) {
    const start = (state.t0 ?? ts) + id * state.bucketTs
    const end = start + state.bucketTs

    state.buckets.set(id, {
      id,
      start,
      end,
      backlog: { sum: 0, cnt: 0 },
      rate: [],
      lat: { sum: 0, cnt: 0 },
      rows: 0,
      dur: 0,
      rps: [],
      bps: [],
      p50: [],
      p90: [],
      p95: [],
      p99: [],
      records: 0,
      codes: {} // code -> times[]
    })
  }

  return state.buckets.get(id)
}

/**
 * @param {object} state
 * @param {Function} mapRow
 * @returns {any[]}
 */
function dumpBuckets(state, mapRow) {
  if (!state.bucketTs) {
    return []
  }

  return [...state.buckets.keys()].sort((a, b) => a - b).map((id) => mapRow(state.buckets.get(id)))
}

export class ServiceLogsReader {
  /**
   * @param {object} [opts]
   * @param {string|number} [opts.bucket]
   * @param {string|null} [opts.csvDir]
   */
  constructor({ bucket = '1s', csvDir = '' } = {}) {
    this.bucketMs = parseDurationMs(bucket)
    this.csvDir = csvDir
    this.bucketTs = Math.floor(this.bucketMs) // ms
  }

  timeRange(state) {
    if (!fin(state.tMin) || !fin(state.tMax)) {
      return null
    }

    const seconds = (state.tMax - state.tMin) / 1000

    return {
      startTS: state.tMin,
      endTS: state.tMax,
      seconds: +seconds.toFixed(6)
    }
  }

  bucketBounds(state, b) {
    const startS = (b.start - state.tMin) / 1000
    const endS = (b.end - state.tMin) / 1000

    return {
      startS: +startS.toFixed(6),
      endS: +endS.toFixed(6)
    }
  }

  async analyzeAll(paths = {}) {
    const res = {}

    if (paths.backlog) {
      res.backlog = await this.analyzeBacklog(paths.backlog)
    }

    if (paths.tDurable) {
      res.tDurable = await this.analyzeTDurable(paths.tDurable)
    }

    if (paths.committed) {
      res.committed = await this.analyzeCommitted(paths.committed)
    }

    if (paths.load) {
      res.load = await this.analyzeLoad(paths.load)
    }

    if (paths.bdCount) {
      res.bdCount = await this.analyzeBdCount(paths.bdCount)
    }

    if (paths.apiLatency) {
      res.apiLatency = await this.analyzeApiLatency(paths.apiLatency)
    }

    return res
  }

  /**
   * @param {string} file
   * @returns {Promise<object>}
   */
  async analyzeBacklog(file) {
    const state = baseState(this.bucketTs)
    const values = []
    let last = null

    await streamJsonLines(file, (rec) => {
      const ts = num(rec.ts)
      const backlog = num(rec.backlog)

      if (!fin(ts) || !fin(backlog)) {
        return
      }

      bumpWindow(state, ts)

      values.push(backlog)

      const b = getBucket(state, ts)

      if (b) {
        b.backlog.sum += backlog
        b.backlog.cnt++
      }

      if (last) {
        const dt = Math.max(1, ts - last.ts) / 1000
        const d = backlog - last.backlog
        const rate = d / dt

        state.rates.push(rate)

        if (b) {
          b.rate.push(rate)
        }
      }

      last = { ts, backlog }
    })

    const pBacklog = pctSummary(values)
    const pRate = pctSummary(state.rates)

    const buckets = dumpBuckets(state, (b) => ({
      ...this.bucketBounds(state, b),
      backlogAvg: fix(avgSafe(b.backlog.sum, b.backlog.cnt)),
      rateP99: percentile(b.rate, 0.99),
      rateP95: percentile(b.rate, 0.95),
      rateP90: percentile(b.rate, 0.9),
      rateP50: percentile(b.rate, 0.5)
    }))

    const summary = {
      file: path.resolve(file),
      timeRange: this.timeRange(state),
      backlog: {
        min: min(values),
        max: max(values),
        p99: pBacklog.p99,
        p95: pBacklog.p95,
        p90: pBacklog.p90,
        p50: pBacklog.p50
      },
      rateItemsPerS: state.rates.length
        ? {
            p99: pRate.p99,
            p95: pRate.p95,
            p90: pRate.p90,
            p50: pRate.p50
          }
        : null,
      bucketMS: Math.round(this.bucketTs),
      buckets
    }

    if (this.csvDir) {
      fs.writeFileSync(path.join(this.csvDir, 'backlog_result.json'), JSON.stringify(summary, null, 2))
    }

    return summary
  }

  /**
   * @param {string} file
   * @returns {Promise<object>}
   */
  async analyzeTDurable(file) {
    const state = baseState(this.bucketTs)
    const times = []

    await streamJsonLines(file, (rec) => {
      const ts = num(rec.ts)
      const t = num(rec.time)

      if (!fin(ts) || !fin(t)) {
        return
      }

      bumpWindow(state, ts)
      times.push(t)
      const b = getBucket(state, ts)

      if (b) {
        b.lat.sum += t
        b.lat.cnt++
      }
    })

    const p = pctSummary(times)
    const buckets = dumpBuckets(state, (b) => ({
      ...this.bucketBounds(state, b),
      timeAvgMs: fix(avgSafe(b.lat.sum, b.lat.cnt))
    }))

    const summary = {
      file: path.resolve(file),
      timeRange: this.timeRange(state),
      timeMS: times.length
        ? {
            avg: fix(avg(times)),
            max: fix(max(times)),
            p99: p.p99,
            p95: p.p95,
            p90: p.p90,
            p50: p.p50
          }
        : null,
      bucketMS: Math.round(this.bucketTs),
      buckets
    }

    if (this.csvDir) {
      fs.writeFileSync(path.join(this.csvDir, 'durable_result.json'), JSON.stringify(summary, null, 2))
    }

    return summary
  }

  /**
   * @param {string} file
   * @returns {Promise<object>}
   */
  async analyzeCommitted(file) {
    const state = baseState(this.bucketTs)
    const durations = []
    const rpsSamples = []

    let totalRows = 0

    await streamJsonLines(file, (rec) => {
      const ts = num(rec.ts)
      const rows = num(rec.rows)
      const dur = num(rec.duration) // ms

      if (!fin(ts) || !fin(rows) || !fin(dur) || dur <= 0) {
        return
      }

      bumpWindow(state, ts)
      totalRows += rows
      const rps = rows / (dur / 1000)

      durations.push(dur)
      rpsSamples.push(rps)
      const b = getBucket(state, ts)

      if (b) {
        b.rows += rows
        b.dur += dur
        b.rps.push(rps)
      }
    })

    const pDur = pctSummary(durations)
    const pRps = pctSummary(rpsSamples)
    const buckets = dumpBuckets(state, (b) => ({
      ...this.bucketBounds(state, b),
      rows: b.rows,
      rpsP99: percentile(b.rps, 0.99),
      rpsP95: percentile(b.rps, 0.95),
      rpsP90: percentile(b.rps, 0.9),
      rpsP50: percentile(b.rps, 0.5)
    }))

    const summary = {
      file: path.resolve(file),
      timeRange: this.timeRange(state),
      totals: { rows: totalRows },
      durationMs: durations.length
        ? {
            avg: fix(avg(durations)),
            max: fix(max(durations)),
            p99: pDur.p99,
            p95: pDur.p95,
            p90: pDur.p90,
            p50: pDur.p50
          }
        : null,
      rps: rpsSamples.length
        ? {
            avg: fix(avg(rpsSamples)),
            max: fix(max(rpsSamples)),
            p99: pRps.p99,
            p95: pRps.p95,
            p90: pRps.p90,
            p50: pRps.p50
          }
        : null,
      bucketMS: Math.round(this.bucketTs),
      buckets
    }

    if (this.csvDir) {
      fs.writeFileSync(path.join(this.csvDir, 'commited_result.json'), JSON.stringify(summary, null, 2))
    }

    return summary
  }

  /**
   * @param {string} file
   * @returns {Promise<object>}
   */
  async analyzeLoad(file) {
    const state = baseState(this.bucketTs)
    const bps = [],
      p50 = [],
      p90 = [],
      p95 = [],
      p99 = [],
      res = []

    await streamJsonLines(file, (rec) => {
      const ts = num(rec.ts)

      if (!fin(ts)) {
        return
      }

      bumpWindow(state, ts)
      pushIfNum(bps, rec.bps)
      pushIfNum(p50, rec.p50)
      pushIfNum(p90, rec.p90)
      pushIfNum(p95, rec.p95)
      pushIfNum(p99, rec.p99)
      pushIfNum(res, rec.res)

      const b = getBucket(state, ts)

      if (b) {
        pushIfNum(b.bps, rec.bps)
        pushIfNum(b.p50, rec.p50)
        pushIfNum(b.p90, rec.p90)
        pushIfNum(b.p95, rec.p95)
        pushIfNum(b.p99, rec.p99)
      }
    })

    const pBps = pctSummary(bps)
    const summary = {
      file: path.resolve(file),
      timeRange: this.timeRange(state),
      bps: bps.length ? { avg: fix(avg(bps)), max: fix(max(bps)), ...pBps } : null,
      latenciesMs: {
        p50: pctSummary(p50),
        p90: pctSummary(p90),
        p95: pctSummary(p95),
        p99: pctSummary(p99)
      },
      resultsCount: maxSafe(res),
      bucketMS: Math.round(this.bucketTs),
      buckets: dumpBuckets(state, (b) => ({
        ...this.bucketBounds(state, b),
        bpsP99: percentile(b.bps, 0.99),
        bpsP95: percentile(b.bps, 0.95),
        bpsP90: percentile(b.bps, 0.9),
        bpsP50: percentile(b.bps, 0.5),
        p50p50: percentile(b.p50, 0.5),
        p90p50: percentile(b.p90, 0.5),
        p95p50: percentile(b.p95, 0.5),
        p99p50: percentile(b.p99, 0.5)
      }))
    }

    if (this.csvDir) {
      fs.writeFileSync(path.join(this.csvDir, 'load_result.json'), JSON.stringify(summary, null, 2))
    }

    return summary
  }

  /**
   * @param {string} file
   * @returns {Promise<object>}
   */
  async analyzeBdCount(file) {
    const state = baseState(this.bucketTs)

    let last = null

    const deltas = []
    const speeds = []

    await streamJsonLines(file, (rec) => {
      const ts = num(rec.ts)
      const records = num(rec.records)

      if (!fin(ts) || !fin(records)) {
        return
      }

      bumpWindow(state, ts)

      const b = getBucket(state, ts)

      if (last) {
        const d = Math.max(0, records - last.records)
        const dt = Math.max(1, ts - last.ts) / 1000
        const rps = d / dt

        deltas.push(d)
        speeds.push(rps)
        if (b) {
          b.records += d
          b.rps.push(rps)
        }
      }

      last = { ts, records }
    })

    const pDelta = pctSummary(deltas)
    const pRps = pctSummary(speeds)
    const buckets = dumpBuckets(state, (b) => ({
      ...this.bucketBounds(state, b),
      records: b.records,
      rpsP99: percentile(b.rps, 0.99),
      rpsP95: percentile(b.rps, 0.95),
      rpsP90: percentile(b.rps, 0.9),
      rpsP50: percentile(b.rps, 0.5)
    }))

    const summary = {
      file: path.resolve(file),
      timeRange: this.timeRange(state),
      totals: { records: sum(deltas) },
      deltaPerSample: deltas.length ? { ...pDelta, avg: fix(avg(deltas)), max: max(deltas) } : null,
      rps: speeds.length ? { ...pRps, avg: fix(avg(speeds)), max: fix(max(speeds)) } : null,
      bucketMS: Math.round(this.bucketTs),
      buckets
    }

    if (this.csvDir) {
      fs.writeFileSync(path.join(this.csvDir, 'bd_result.json'), JSON.stringify(summary, null, 2))
    }

    return summary
  }

  /**
   * @param {string} file
   * @returns {Promise<object>}
   */
  async analyzeApiLatency(file) {
    const state = baseState(this.bucketTs)
    const times = []
    const byCode = new Map() // code -> times[]

    await streamJsonLines(file, (rec) => {
      const ts = num(rec.ts)
      const t = num(rec.time)
      const c = rec.code

      if (!fin(ts) || !fin(t)) {
        return
      }

      bumpWindow(state, ts)
      times.push(t)
      const arr = getMap(byCode, c, () => [])

      arr.push(t)
      const b = getBucket(state, ts)

      if (b) {
        b.lat.sum += t
        b.lat.cnt++
        pushIfNum((b.codes[c] ??= []), t)
      }
    })

    const pAll = pctSummary(times)
    const codes = Object.fromEntries([...byCode.entries()].map(([code, arr]) => [code, pctSummary(arr)]))
    const buckets = dumpBuckets(state, (b) => ({
      ...this.bucketBounds(state, b),
      timeAvgMs: fix(avgSafe(b.lat.sum, b.lat.cnt))
    }))

    const summary = {
      file: path.resolve(file),
      timeRange: this.timeRange(state),
      timeMS: times.length
        ? {
            avg: fix(avg(times)),
            max: fix(max(times)),
            p99: pAll.p99,
            p95: pAll.p95,
            p90: pAll.p90,
            p50: pAll.p50
          }
        : null,
      byCode: codes,
      bucketMS: Math.round(this.bucketTs),
      buckets
    }

    if (this.csvDir && times.length) {
      fs.writeFileSync(path.join(this.csvDir, 'latency.json'), JSON.stringify(summary, null, 2))
    }

    return summary
  }
}
