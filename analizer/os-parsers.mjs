import { getMap, has } from '../utils/helpers.mjs'
import { fin, num, posDelta } from '../utils/math.mjs'

/**
 * @param {object} state
 * @param {object} bucket
 * @param {object} fields
 * @returns {void}
 */
export function cpu(state, bucket, fields) {
  if (has(fields.time_active)) {
    const usage = num(fields.time_active)

    if (fin(usage)) {
      state.cpuUsage.push(usage)
      state.cpuUsageSum += usage
      state.cpuCount++

      if (usage > state.cpuUsageMax) {
        state.cpuUsageMax = usage
      }

      if (bucket) {
        bucket.cpu.sum += usage
        bucket.cpu.cnt++
      }
    }
  }

  if (has(fields.time_iowait)) {
    const iow = num(fields.time_iowait)

    if (fin(iow)) {
      state.cpuIOW.push(iow)
      state.cpuIOWaitSum += iow

      if (iow > state.cpuIOWaitMax) {
        state.cpuIOWaitMax = iow
      }

      if (bucket) {
        bucket.iow.sum += iow
        bucket.iow.cnt++
      }
    }
  }
}

/**
 * @param {object} state
 * @param {object} bucket
 * @param {object} fields
 * @returns {void}
 */
export function mem(state, bucket, fields) {
  if (has(fields.used_percent)) {
    const percent = num(fields.used_percent)

    if (fin(percent)) {
      state.memUsedPct.push(percent)
      state.memCount++
      state.memUsedPctSum += percent

      if (percent > state.memUsedPctMax) {
        state.memUsedPctMax = percent
      }

      if (percent < state.memUsedPctMin) {
        state.memUsedPctMin = percent
      }

      if (bucket) {
        bucket.mem.sum += percent
        bucket.mem.cnt++
      }
    }
  }
}

/**
 * @param {object} state
 * @param {object} bucket
 * @param {object} fields
 * @param {string} device
 * @param {number} ts
 * @returns {void}
 */
export function diskIO(state, bucket, fields, device, ts) {
  const entry = getMap(state.disk, device, () => ({
    last: null,
    agg: { spanMs: 0, readBytes: 0, writeBytes: 0, reads: 0, writes: 0, ioUtilSum: 0, ioUtilCount: 0 }
  }))

  if (has(fields.io_util)) {
    const util = num(fields.io_util)

    if (fin(util)) {
      entry.agg.ioUtilSum += util
      entry.agg.ioUtilCount++

      if (bucket) {
        const bd = getMap(bucket.disk, device, () => ({ rB: 0, wB: 0, r: 0, w: 0, ioUtilSum: 0, ioUtilCnt: 0 }))

        bd.ioUtilSum += util
        bd.ioUtilCnt++
      }
    }
  }

  const rB = num(fields.read_bytes)
  const wB = num(fields.write_bytes)
  const r = num(fields.reads)
  const w = num(fields.writes)

  if (fin(ts) && [rB, wB, r, w].some(fin)) {
    if (entry.last && fin(entry.last.ts)) {
      const dt = Math.max(1, ts - entry.last.ts) // ns

      const d = {
        rB: posDelta(rB, entry.last.rB),
        wB: posDelta(wB, entry.last.wB),
        r: posDelta(r, entry.last.r),
        w: posDelta(w, entry.last.w)
      }

      entry.agg.spanMs += dt
      entry.agg.readBytes += d.rB
      entry.agg.writeBytes += d.wB
      entry.agg.reads += d.r
      entry.agg.writes += d.w

      if (bucket) {
        const bd = getMap(bucket.disk, device, () => ({ rB: 0, wB: 0, r: 0, w: 0, ioUtilSum: 0, ioUtilCnt: 0 }))

        bd.rB += d.rB
        bd.wB += d.wB
        bd.r += d.r
        bd.w += d.w
      }
    }

    entry.last = { ts, rB, wB, r, w }
  }
}

/**
 * @param {object} state
 * @param {object} bucket
 * @param {object} fields
 * @param {string} cname
 * @param {number} ts
 * @returns {void}
 */
export function dockerNet(state, bucket, fields, cname, ts) {
  const rx = num(fields.rx_bytes)
  const tx = num(fields.tx_bytes)

  if (!fin(rx) && !fin(tx)) {
    return
  }

  const e = getMap(state.net, cname, () => ({ last: null, agg: { rxBytes: 0, txBytes: 0 } }))

  if (e.last) {
    const dRx = posDelta(rx, e.last.rx)
    const dTx = posDelta(tx, e.last.tx)

    e.agg.rxBytes += dRx
    e.agg.txBytes += dTx
    if (bucket) {
      const nb = getMap(bucket.net, cname, () => ({ rx: 0, tx: 0 }))

      nb.rx += dRx
      nb.tx += dTx
    }
  }

  e.last = { ts, rx, tx }
}

/**
 * @param {object} state
 * @param {object} bucket
 * @param {object} fields
 * @param {string} cname
 * @returns {void}
 */
export function dockerCPU(state, bucket, fields, cname) {
  const p = num(fields.usage_percent)

  if (fin(p)) {
    const e = getMap(state.contCPU, cname, () => ({ cnt: 0, sum: 0, max: -Infinity, samples: [] }))

    e.cnt++
    e.sum += p

    if (p > e.max) {
      e.max = p
    }

    e.samples.push(p)

    if (bucket) {
      const bc = getMap(bucket.contCPU, cname, () => ({ sum: 0, cnt: 0 }))

      bc.sum += p
      bc.cnt++
    }
  }
}

/**
 * @param {object} state
 * @param {object} bucket
 * @param {object} fields
 * @param {string} cname
 * @returns {void}
 */
export function dockerMEM(state, bucket, fields, cname) {
  const p = num(fields.usage_percent)

  if (fin(p)) {
    const e = getMap(state.contMem, cname, () => ({ cnt: 0, sum: 0, max: -Infinity, samples: [] }))

    e.cnt++
    e.sum += p

    if (p > e.max) {
      e.max = p
    }

    e.samples.push(p)

    if (bucket) {
      const bm = getMap(bucket.contMem, cname, () => ({ sum: 0, cnt: 0 }))

      bm.sum += p
      bm.cnt++
    }
  }
}
