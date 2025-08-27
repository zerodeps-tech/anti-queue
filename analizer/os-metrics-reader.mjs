import fs from 'node:fs'
import path from 'node:path'
import { avgSafe, fin, fix, num, pctSummary } from '../utils/math.mjs'
import { parseDurationMs, rankTop } from '../utils/helpers.mjs'
import { ensureDIR, ensureDIRSync, streamJsonLines } from '../utils/fs.mjs'
import { cpu, diskIO, dockerCPU, dockerMEM, dockerNet, mem } from './os-parsers.mjs'

export class OsMetricsReader {
  /**
   * @param {object} [opts]
   * @param {string[]} [opts.devices]   - disk filter by tags.name
   * @param {string|number} [opts.bucket] - bucket size
   * @param {number} [opts.topN]      - top N containers in summary
   * @param {string|null} [opts.csvDir] - directory to write CSVs
   */
  constructor({ devices = [], bucket = '1s', topN = 10, csvDir = '' } = {}) {
    this.devices = devices
    this.bucketMs = parseDurationMs(bucket)
    this.topN = topN
    this.csvDir = csvDir

    this.#resetState()
  }

  /**
   * @param {string} name
   * @returns {boolean}
   */
  #wantContainer(name) {
    if (/loadgen|telegraf/i.test(name)) {
      return false
    }

    const stackName = this.#inputFile.split('/').at(-3)

    return name.toLowerCase().startsWith(`${stackName.toLowerCase()}-`)
  }

  /**
   * @param {string} filePath
   * @returns {Promise<{object}>}
   */
  async analyzeFile(filePath) {
    this.#resetState()
    this.#inputFile = filePath

    await streamJsonLines(filePath, (rec) => this.#ingestRecord(rec))

    const result = this.#finalize()

    if (this.csvDir) {
      ensureDIRSync(this.csvDir)
      fs.writeFileSync(path.join(this.csvDir, 'os_result.json'), JSON.stringify(result, null, 2))
    }

    return result
  }

  #inputFile = ''

  #resetState() {
    this.state = {
      t0: null,
      tMin: Infinity,
      tMax: -Infinity,
      rows: 0,

      // CPU samples
      cpuUsage: [],
      cpuIOW: [],
      cpuCount: 0,
      cpuUsageSum: 0,
      cpuUsageMax: -Infinity,
      cpuIOWaitSum: 0,
      cpuIOWaitMax: -Infinity,

      // MEM samples
      memUsedPct: [],
      memCount: 0,
      memUsedPctSum: 0,
      memUsedPctMax: -Infinity,
      memUsedPctMin: Infinity,

      // Disk per device (counters -> deltas)
      disk: new Map(), // dev -> { last:{ts,rB,wB,r,w}, agg:{spanMs, readBytes, writeBytes, reads, writes, ioUtilSum, ioUtilCount} }

      // NET per container (counters -> deltas)
      net: new Map(), // name -> { last:{ts,rx,tx}, agg:{rxBytes,txBytes} }

      // Container CPU/MEM (samples)
      contCPU: new Map(), // name -> { cnt,sum,max, samples:[] }
      contMem: new Map(), // name -> { cnt,sum,max, samples:[] }
      runningSet: new Set(),

      // Buckets
      bucketMs: this.bucketMs,
      buckets: new Map() // id -> bucket
    }
  }

  /**
   * @param {object} rec
   * @returns {void}
   */
  #ingestRecord(rec) {
    const ts = num(rec.timestamp)

    if (fin(ts)) {
      if (ts < this.state.tMin) {
        this.state.tMin = ts
      }

      if (ts > this.state.tMax) {
        this.state.tMax = ts
      }
    }

    this.state.rows++

    const name = rec.name
    const fields = rec.fields || {}
    const tags = rec.tags || {}
    const bucket = fin(ts) ? this.getBucket(ts) : null

    // noinspection SpellCheckingInspection
    switch (name) {
      case 'cpu': {
        return cpu(this.state, bucket, fields)
      }

      case 'mem': {
        return mem(this.state, bucket, fields)
      }

      case 'diskio': {
        const device = tags.name

        if (!device || !this.#wantDevice(name)) {
          return
        }

        return diskIO(this.state, bucket, fields, device, ts)
      }

      case 'docker_container_net': {
        const cname = tags.container_name || tags.container || tags.name

        if (!this.#wantContainer(cname)) {
          break
        }

        return dockerNet(this.state, bucket, fields, cname, ts)
      }

      case 'docker_container_cpu': {
        const cname = tags.container_name || tags.container || tags.name

        if (!this.#wantContainer(cname)) {
          break
        }

        return dockerCPU(this.state, bucket, fields, cname)
      }

      case 'docker_container_mem': {
        const cname = tags.container_name

        if (!this.#wantContainer(cname)) {
          break
        }

        return dockerMEM(this.state, bucket, fields, cname)
      }

      case 'docker_container_status': {
        const cname = tags.container_name

        if (!this.#wantContainer(cname)) {
          break
        }

        break
      }

      default:
        break
    }
  }

  /**
   * @returns {object}
   */
  #finalize() {
    const s = this.state
    const spanMs = Math.max(0, s.tMax - s.tMin)
    const spanSec = spanMs / 1000

    // CPU/MEM averages
    const cpuAvg = avgSafe(s.cpuUsageSum, s.cpuCount)
    const iowAvg = avgSafe(s.cpuIOWaitSum, s.cpuCount)
    const memAvg = avgSafe(s.memUsedPctSum, s.memCount)

    // Disk per device
    const diskAgg = [...s.disk.entries()]
      .map(([dev, d]) => {
        const a = d.agg
        const secs = a.spanMs / 1000 || spanSec || 1

        return {
          device: dev,
          span: +secs.toFixed(3),
          readMBs: +(a.readBytes / 1048576 / secs).toFixed(3),
          writeMBs: +(a.writeBytes / 1048576 / secs).toFixed(3),
          readsPerS: +(a.reads / secs).toFixed(2),
          writesPerS: +(a.writes / secs).toFixed(2),
          ioUtilAvg: a.ioUtilCount ? +(a.ioUtilSum / a.ioUtilCount).toFixed(3) : null
        }
      })
      .sort((a, b) => b.readMBs + b.writeMBs - (a.readMBs + a.writeMBs))

    // Net by container
    const netAgg = [...s.net.entries()]
      .map(([name, e]) => {
        const rxMB = e.agg.rxBytes / 1048576
        const txMB = e.agg.txBytes / 1048576

        return {
          container: name,
          rxMB: +rxMB.toFixed(3),
          txMB: +txMB.toFixed(3),
          rxMBs: spanSec ? +(rxMB / spanSec).toFixed(3) : null,
          txMBs: spanSec ? +(txMB / spanSec).toFixed(3) : null
        }
      })
      .sort((a, b) => b.rxMB + b.txMB - (a.rxMB + a.txMB))

    // Containers top with percentiles
    const contCPU = rankTop(s.contCPU, this.topN, (e) => ({
      container: e.name,
      cpuAvg: +(e.sum / e.cnt).toFixed(3),
      cpuMax: +e.max.toFixed(3),
      ...pctSummary(e.samples)
    }))

    const contMem = rankTop(s.contMem, this.topN, (e) => ({
      container: e.name,
      memAvg: +(e.sum / e.cnt).toFixed(3),
      memMax: +e.max.toFixed(3),
      ...pctSummary(e.samples)
    }))

    // Summary percentiles
    const cpuP = pctSummary(s.cpuUsage)
    const iowP = pctSummary(s.cpuIOW)
    const memP = pctSummary(s.memUsedPct)

    // Buckets
    const bucketCpuAvg = []
    const bucketMemAvg = []
    const bucketDiskR = []
    const bucketDiskW = []
    const bucketNetRx = []
    const bucketNetTx = []
    const bucketRows = []

    if (s.bucketMs) {
      const ids = [...s.buckets.keys()].sort((a, b) => a - b)

      for (const id of ids) {
        const b = s.buckets.get(id)
        const durS = (b.end - b.start) / 1000

        const cpuAvgB = b.cpu.cnt ? b.cpu.sum / b.cpu.cnt : NaN
        const iowAvgB = b.iow.cnt ? b.iow.sum / b.iow.cnt : NaN
        const memAvgB = b.mem.cnt ? b.mem.sum / b.mem.cnt : NaN

        // disk totals per bucket
        let rB = 0,
          wB = 0,
          r = 0,
          w = 0,
          ioSum = 0,
          ioCnt = 0

        for (const [, d] of b.disk) {
          rB += d.rB
          wB += d.wB
          r += d.r
          w += d.w
          ioSum += d.ioUtilSum
          ioCnt += d.ioUtilCnt
        }

        const readMBs = durS ? rB / 1048576 / durS : NaN
        const writeMBs = durS ? wB / 1048576 / durS : NaN
        const rps = durS ? r / durS : NaN
        const wps = durS ? w / durS : NaN
        const ioU = ioCnt ? ioSum / ioCnt : NaN

        // net totals across containers
        let rxB = 0,
          txB = 0

        for (const [, n] of b.net) {
          rxB += n.rx
          txB += n.tx
        }

        const rxMBs = durS ? rxB / 1048576 / durS : NaN
        const txMBs = durS ? txB / 1048576 / durS : NaN

        if (fin(cpuAvgB)) {
          bucketCpuAvg.push(cpuAvgB)
        }

        if (fin(memAvgB)) {
          bucketMemAvg.push(memAvgB)
        }

        if (fin(readMBs)) {
          bucketDiskR.push(readMBs)
        }

        if (fin(writeMBs)) {
          bucketDiskW.push(writeMBs)
        }

        if (fin(rxMBs)) {
          bucketNetRx.push(rxMBs)
        }

        if (fin(txMBs)) {
          bucketNetTx.push(txMBs)
        }

        bucketRows.push({
          startISO: new Date(b.start).toISOString(),
          endISO: new Date(b.end).toISOString(),
          cpuAvg: fix(cpuAvgB),
          iowAvg: fix(iowAvgB),
          memAvg: fix(memAvgB),
          diskReadMBs: fix(readMBs),
          diskWriteMBs: fix(writeMBs),
          diskRPS: fix(rps),
          diskWPS: fix(wps),
          diskIOUtilAvg: fin(ioU) ? +ioU.toFixed(3) : '',
          netRXMBs: fix(rxMBs),
          netTXMBs: fix(txMBs)
        })
      }
    }

    return {
      file: this.#inputFile ? path.resolve(this.#inputFile) : undefined,
      lines: s.rows,
      timeRange:
        Number.isFinite(s.tMin) && Number.isFinite(s.tMax)
          ? {
              startISO: new Date(s.tMin).toISOString(),
              endISO: new Date(s.tMax).toISOString(),
              seconds: +((s.tMax - s.tMin) / 1000).toFixed(3)
            }
          : null,

      cpu: s.cpuCount
        ? {
            avg: +cpuAvg.toFixed(3),
            max: +s.cpuUsageMax.toFixed(3),
            p99: cpuP.p99,
            p95: cpuP.p95,
            p90: cpuP.p90,
            p50: cpuP.p50,
            ioWait: s.cpuIOWaitSum
              ? {
                  avg: +iowAvg.toFixed(3),
                  max: +s.cpuIOWaitMax.toFixed(3),
                  p99: iowP.p99,
                  p95: iowP.p95,
                  p90: iowP.p90,
                  p50: iowP.p50
                }
              : null
          }
        : null,

      mem: s.memCount
        ? {
            avg: +memAvg.toFixed(3),
            min: +s.memUsedPctMin.toFixed(3),
            max: +s.memUsedPctMax.toFixed(3),
            p99: memP.p99,
            p95: memP.p95,
            p90: memP.p90,
            p50: memP.p50
          }
        : null,

      disk: diskAgg, // per device
      netByContainer: netAgg, // totals & per-second
      containersTopCpu: contCPU, // top list with percentiles
      containersTopMem: contMem,

      bucketMS: s.bucketMs || 0,
      buckets: bucketRows, // time-series rows (if enabled)
      bucketsPercentiles: s.bucketMs
        ? {
            cpuBucketAvg: pctSummary(bucketCpuAvg),
            memBucketAvg: pctSummary(bucketMemAvg),
            diskReadMBs: pctSummary(bucketDiskR),
            diskWriteMBs: pctSummary(bucketDiskW),
            netRXMBs: pctSummary(bucketNetRx),
            netTXMBs: pctSummary(bucketNetTx)
          }
        : null,

      runningContainersObserved: s.runningSet.size || 0
    }
  }

  /**
   * @param {string|number} id
   * @param {string|number} start
   * @param {string|number} end
   * @returns {object}
   */
  getDefaultBucket(id, start, end) {
    return {
      id,
      start,
      end,
      cpu: { sum: 0, cnt: 0 },
      iow: { sum: 0, cnt: 0 },
      mem: { sum: 0, cnt: 0 },
      /** @type {Map<string, {rB: number, r: number, w: number, ioUtilSum: number, ioUtilCnt:number }>} */
      disk: new Map(),
      /** @type {Map<string, {rx: number, tx: number}>} */
      net: new Map(),
      /** @type {Map<string, {sum: number, cnt: number}>} */
      contCPU: new Map(),
      /** @type {Map<string, {sum: number, cnt: number}>} */
      contMem: new Map()
    }
  }

  #wantDevice(name) {
    const list = this.devices

    return !list.length || list.includes(name)
  }

  /**
   * @param {number} ts
   * @returns {number|null}
   */
  bucketId(ts) {
    const ms = this.state.bucketMs

    if (!ms) {
      return null
    }

    if (this.state.t0 == null) {
      this.state.t0 = ts
    }

    return Math.floor((ts - this.state.t0) / ms)
  }

  /**
   * @param {number} ts
   * @returns {?object}
   */
  getBucket(ts) {
    const id = this.bucketId(ts)

    if (id === null) {
      return null
    }

    if (!this.state.buckets.has(id)) {
      const start = (this.state.t0 ?? ts) + id * this.state.bucketMs
      const end = start + this.state.bucketMs

      this.state.buckets.set(id, this.getDefaultBucket(id, start, end))
    }

    return this.state.buckets.get(id)
  }
}
