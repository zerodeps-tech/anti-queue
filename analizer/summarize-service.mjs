import { avg, fin, maxSafe, minSafe, variance } from '../utils/math.mjs'
import { pushIfNum } from '../utils/helpers.mjs'

/**
 * @param {Array<{startS?: number, endS: number, backlogAvg: number}>} buckets
 * @returns {?number}
 */
function computeBacklogAUC(buckets) {
  if (!Array.isArray(buckets) || buckets.length === 0) {
    return null
  }

  let auc = 0

  for (let i = 0; i < buckets.length; i++) {
    const b = buckets[i]
    const prevEnd = i > 0 ? buckets[i - 1].endS : 0
    const start = fin(b.startS) ? b.startS : prevEnd
    const end = b.endS
    const dt = end - start

    if (!fin(dt)) {
      continue
    }

    if (typeof b.backlogAvg !== 'number') {
      continue
    }

    auc += b.backlogAvg * dt
  }

  return auc
}

/**
 * @param {?number} p99
 * @param {?number} p50
 * @returns {?number}
 */
function computeTailIndex(p99, p50) {
  if (typeof p99 !== 'number') {
    return 0
  }

  if (typeof p50 !== 'number') {
    return 0
  }

  if (p50 <= 0) {
    return 0
  }

  return p99 / p50
}

/**
 * @param {object} report
 * @returns {{cv: ?number, min: ?number, max: ?number}}
 */
function computeCommittedRpsStats(report) {
  const buckets = report?.committed?.buckets

  if (!Array.isArray(buckets)) {
    return { cv: null, min: null, max: null }
  }

  const series = []

  for (const b of buckets) {
    pushIfNum(series, b.rpsP50)
  }

  if (series.length <= 1) {
    return { cv: null, min: null, max: null }
  }

  const mean = avg(series)
  const std = Math.sqrt(variance(series))

  const cv = mean !== 0 ? std / mean : null
  const min = minSafe(series)
  const max = maxSafe(series)

  return { cv, min, max }
}

/**
 * @param {object} backlogSection
 * @param {number} targetRps
 * @returns {{
 *   backlogMax: ?number,
 *   timeStart: ?number,
 *   timePeak: ?number,
 *   timeZero: ?number,
 *   growthRate: ?number,
 *   drainRate: ?number,
 *   timeToPeak: ?number,
 *   timeToHalf: ?number,
 *   timeToDrain: ?number,
 *   timeLowWatermark: ?number,
 *   timeToLowWatermark: ?number,
 *   auc: ?number,
 *   peakDelaySeconds: ?number,
 *   drainEfficiency: ?number
 * }}
 */
function analyzeBacklog(backlogSection, targetRps) {
  const buckets = Array.isArray(backlogSection?.buckets) ? backlogSection.buckets : []
  const backlogMax = backlogSection?.backlog?.max ?? null

  let startIndex = null
  let peakIndex = null
  let lastNonZeroIndex = null
  let peakValue = -1

  for (let i = 0; i < buckets.length; i++) {
    const value = buckets[i]?.backlogAvg

    if (typeof value !== 'number') {
      continue
    }

    if (value > 0 && startIndex == null) {
      startIndex = i
    }

    if (value > peakValue) {
      peakValue = value
      peakIndex = i
    }

    if (value > 0) {
      lastNonZeroIndex = i
    }
  }

  const getTime = (idx) => {
    if (idx == null) {
      return null
    }

    const b = buckets[idx]

    return b?.endS ?? null
  }

  let growthRate = null

  if (startIndex != null && peakIndex != null && peakIndex > startIndex) {
    const first = buckets[startIndex]
    const peak = buckets[peakIndex]
    const dv = peak.backlogAvg - first.backlogAvg
    const dt = peak.endS - first.endS

    if (fin(dt) && dt !== 0) {
      growthRate = dv / dt
    }
  }

  let drainRate = null

  if (lastNonZeroIndex != null && peakIndex != null && lastNonZeroIndex > peakIndex) {
    const peak = buckets[peakIndex]
    const last = buckets[lastNonZeroIndex]
    const dv = peak.backlogAvg // до низа считаем “сколько слили”
    const dt = last.endS - peak.endS

    if (fin(dt) && dt !== 0) {
      drainRate = dv / dt
    }
  }

  const tStart = getTime(startIndex)
  const tPeak = getTime(peakIndex)
  const tZero = getTime(lastNonZeroIndex)

  const timeToPeak = tStart != null && tPeak != null ? tPeak - tStart : null
  const timeToDrain = tZero != null && tPeak != null ? tZero - tPeak : null

  const peak = peakValue > 0 ? peakValue : null
  const halfThreshold = peak != null ? 0.5 * peak : null
  const lowThreshold = peak != null ? 0.05 * peak : null

  let halfIndex = null
  let fiveIndex = null
  let lowIndex = null

  if (peakIndex != null) {
    for (let i = peakIndex; i < buckets.length; i++) {
      const value = buckets[i]?.backlogAvg

      if (typeof value !== 'number') {
        continue
      }

      if (halfIndex == null && halfThreshold != null && value <= halfThreshold) {
        halfIndex = i
      }

      if (fiveIndex == null && lowThreshold != null && value <= lowThreshold) {
        fiveIndex = i
      }

      if (lowIndex == null && lowThreshold != null && value <= lowThreshold) {
        lowIndex = i
      }

      if (halfIndex != null && fiveIndex != null && lowIndex != null) {
        break
      }
    }
  }

  const tHalf = halfIndex == null ? null : getTime(halfIndex)
  const tLow = lowIndex == null ? null : getTime(lowIndex)

  const timeToHalf = tHalf != null && tPeak != null ? tHalf - tPeak : null
  const timeToLowWatermark = tLow != null && tPeak != null ? tLow - tPeak : null

  const auc = computeBacklogAUC(buckets)

  const peakDelaySeconds = peak != null && targetRps > 0 ? peak / targetRps : null
  const drainEfficiency = typeof drainRate === 'number' && targetRps > 0 ? drainRate / targetRps : null

  return {
    backlogMax,
    timeStart: tStart,
    timePeak: tPeak,
    timeZero: tZero,
    growthRate,
    drainRate,
    timeToPeak,
    timeToHalf,
    timeToDrain,
    timeLowWatermark: tLow,
    timeToLowWatermark,
    auc,
    peakDelaySeconds,
    drainEfficiency
  }
}

/**
 * @param {string} serviceName
 * @param {object} report
 * @returns {object}
 */
export function summarizeService(serviceName, report) {
  const apiLatencyMs = report.apiLatency?.timeMS ?? {}
  const durableMs = report.tDurable?.timeMS ?? {}
  const committedDurationMs = report.committed?.durationMs ?? {}
  const committedRps = report.committed?.rps ?? {}
  const committedTotals = report.committed?.totals ?? {}
  const backlogSection = report.backlog ?? {}

  const TARGET_RPS = 500
  const backlog = analyzeBacklog(backlogSection, TARGET_RPS)

  const apiP50 = apiLatencyMs?.p50
  const durableP50 = durableMs?.p50
  const commitP50 = committedDurationMs?.p50

  const apiTailIndex = computeTailIndex(apiLatencyMs?.p99, apiP50)
  const durableTailIndex = computeTailIndex(durableMs?.p99, durableP50)
  const commitTailIndex = computeTailIndex(committedDurationMs?.p99, commitP50)

  const { cv: commitRpsCv, min: commitRpsMin, max: commitRpsMax } = computeCommittedRpsStats(report)

  const rowsTotal = committedTotals?.rows
  let per10k = null

  if (typeof rowsTotal === 'number' && rowsTotal > 0) {
    per10k = rowsTotal / 10000
  }

  let backlogPeakPer10k = null

  if (per10k != null && backlog?.backlogMax != null) {
    backlogPeakPer10k = backlog.backlogMax / per10k
  }

  let backlogAucPer10k = null

  if (per10k != null && backlog?.auc != null) {
    backlogAucPer10k = backlog.auc / per10k
  }

  return {
    service: serviceName,

    // SLA
    apiP99ms: apiLatencyMs?.p99,
    apiAvgMs: apiLatencyMs?.avg,
    apiMaxMs: apiLatencyMs?.max,
    slaOK: typeof apiLatencyMs?.p99 === 'number' ? apiLatencyMs.p99 <= 50 : null,

    // Durable
    durableP99ms: durableMs?.p99,
    durableAvgMs: durableMs?.avg,
    durableMaxMs: durableMs?.max,

    // Commit
    commitP99Ms: committedDurationMs?.p99,
    commitAvgMs: committedDurationMs?.avg,
    commitMaxMs: committedDurationMs?.max,
    commitRpsAvg: committedRps?.avg,
    commitRowsTotal: rowsTotal,

    // Backlog
    backlogMax: backlog?.backlogMax,
    backlogStartS: backlog?.timeStart,
    backlogPeakS: backlog?.timePeak,
    backlogZeroS: backlog?.timeZero,
    growthRateItemsS: backlog?.growthRate,
    drainRateItemsS: backlog?.drainRate,

    // Extra timings
    timeToPeakS: backlog?.timeToPeak,
    timeToHalfPeakS: backlog?.timeToHalf,
    timeToDrainS: backlog?.timeToDrain,
    lowWatermarkS: backlog?.timeLowWatermark,
    timeToLowWatermarkS: backlog?.timeToLowWatermark,

    // AUC & normalized
    backlogAUCItemsXS: backlog?.auc,
    backlogPeakPer10k,
    backlogAUCPer10k: backlogAucPer10k,

    // Delays & efficiency
    backlogDelayPeakS: backlog?.peakDelaySeconds,
    drainEfficiency: backlog?.drainEfficiency,

    // Tail indices
    apiP50ms: apiP50,
    apiTailIndex,
    durableP50ms: durableP50,
    durableTailIndex,
    commitP50ms: commitP50,
    commitTailIndex,

    // Commit RPS stats
    commitRPSCV: commitRpsCv,
    commitRPSMin: commitRpsMin,
    commitRPSMax: commitRpsMax,

    // OS headroom
    netByContainer: report.os.netByContainer,
    containersTopCpu: report.os.containersTopCpu,
    containersTopMem: report.os.containersTopMem,

    // Load
    loadResultsTotal: report?.load?.resultsCount ?? null
  }
}
