import { createReadStream } from 'node:fs'
import { mkdir, open as fsOpen, readdir, rename, stat, truncate } from 'node:fs/promises'
import path from 'node:path'
import crc32 from './crc.mjs'
import Mutex from './mutex.mjs'
import { fsyncDir, safeUnlink } from './fs.mjs'
import delay from './delay.mjs'

/**
 * @param {string} str
 * @returns {string}
 */
function escapeRe(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * wal.<epochMs>.seg
 * @param {string} baseName
 * @param {string} ext
 * @returns {RegExp}
 */
function makeSegRX(baseName, ext) {
  return new RegExp(`^${escapeRe(baseName)}\\.(\\d{6,})(?:-\\d{1,6})?\\.${escapeRe(ext)}$`)
}

/**
 * @param {string} dir
 * @returns {string}
 */
function inflightDirOf(dir) {
  return path.join(dir, '.inflight')
}

/**
 * @param {object | string | Buffer} val
 * @returns {Buffer}
 */
function toBuffer(val) {
  if (Buffer.isBuffer(val)) {
    return val
  }

  if (typeof val === 'string') {
    return Buffer.from(val)
  }

  return Buffer.from(JSON.stringify(val))
}

/**
 * u32 length + u32 crc32 + payload
 * @param {Buffer} payload
 * @returns {Buffer}
 */
function frame(payload) {
  const out = Buffer.allocUnsafe(8)

  out.writeUInt32LE(payload.length, 0)
  out.writeUInt32LE(crc32(payload), 4)
  return Buffer.concat([out, payload], 8 + payload.length)
}

/**
 * @param {string} filePath
 * @param {number} [highWaterMark]
 * @returns {Promise<number>}
 */
async function validPrefixSize(filePath, highWaterMark = 1 << 20) {
  let buf = Buffer.alloc(0)
  let consumed = 0
  const rs = createReadStream(filePath, { highWaterMark })

  try {
    for await (const chunk of rs) {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk

      while (buf.length >= 8) {
        const len = buf.readUInt32LE(0)
        const need = 8 + len

        if (buf.length < need) {
          break
        }

        const payload = buf.subarray(8, need)

        if (crc32(payload) !== buf.readUInt32LE(4)) {
          return consumed
        }

        consumed += need
        buf = buf.subarray(need)
      }
    }
  } catch {
    //
  }

  return consumed
}

/**
 * @yields
 * @param {string} filePath
 * @param {number} highWaterMark
 * @returns {AsyncGenerator<Buffer>}
 */
async function* readFrames(filePath, highWaterMark = 1 << 20) {
  const rs = createReadStream(filePath, { highWaterMark })

  let buf = Buffer.alloc(0)

  rs.on('error', (e) => {
    try {
      rs.destroy(e)
    } catch {
      //
    }
  })

  for await (const chunk of rs) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
    while (buf.length >= 8) {
      const len = buf.readUInt32LE(0)
      const crc = buf.readUInt32LE(4)
      const need = 8 + len

      if (buf.length < need) {
        break
      }

      const payload = buf.subarray(8, need)

      if (crc32(payload) === crc) {
        yield payload
      }

      buf = buf.subarray(need)
    }
  }
}

export default class WAL {
  #segList = []
  #current = null
  #mutex = new Mutex()
  #sequence = 0
  #activeBytes = 0
  #sinceRotateRecords = 0
  #lastAppendAt = 0

  /**
   * @param {object} opts
   * @param {string} opts.dir
   * @param {string} [opts.baseName]
   * @param {string} [opts.ext]
   * @param {number} [opts.flushEveryN]
   * @param {number} [opts.flushEveryBytes]
   * @param {number} [opts.flushEveryMs]
   * @param {number} [opts.rotateBytes]
   * @param {number} [opts.rotateEveryMs]
   * @param {number} [opts.rotateIdleMs]
   * @param {number} [opts.rotateEveryRecords]
   * @param {'json'|'string'|'buffer'} [opts.mode]
   * @param {number} [opts.inflightTtlMs]
   * @param {boolean} [opts.forceRepair]
   */
  constructor({
    dir,
    baseName = 'wal',
    ext = 'seg',
    flushEveryN = 0,
    flushEveryBytes = 0,
    flushEveryMs = 0,
    rotateBytes = 0,
    rotateEveryMs = 0,
    rotateIdleMs = 0,
    rotateEveryRecords = 0,
    mode = 'json',
    inflightTtlMs = 120_000,
    forceRepair = false
  }) {
    if (!dir) {
      throw new Error('WAL: dir is required')
    }

    this.csvDir = dir
    this.baseName = baseName
    this.ext = ext

    this.flushEveryN = flushEveryN
    this.flushEveryBytes = flushEveryBytes
    this.flushEveryMs = flushEveryMs

    this.rotateBytes = rotateBytes
    this.rotateEveryMs = rotateEveryMs | 0
    this.rotateIdleMs = rotateIdleMs | 0
    this.rotateEveryRecords = rotateEveryRecords | 0

    this.mode = mode
    this.inflightTtlMs = inflightTtlMs
    this.forceRepair = forceRepair

    this.activePath = path.join(this.csvDir, `${this.baseName}.${this.ext}`)
    this.segRX = makeSegRX(this.baseName, this.ext)

    this.fileHandle = null

    this.batch = []
    this.batchBytes = 0

    this.timer = null
    this.rotateTimer = null
    this.idleTimer = null

    this.closed = false
    this.flushing = Promise.resolve()
  }

  /**
   * @param {() => {}} run
   * @returns {Promise<void>}
   */
  #enqueue(run) {
    this.flushing = this.flushing.then(run, run)
    return this.flushing
  }

  async #flushNow() {
    if (!this.fileHandle) {
      return
    }

    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }

    if (this.batch.length === 0) {
      return
    }

    const batch = this.batch

    this.batch = []
    this.batchBytes = 0

    const written = batch.reduce((s, b) => s + b.length, 0)

    await this.fileHandle.writev(batch)
    await this.fileHandle.datasync()

    this.#activeBytes += written

    if (this.rotateBytes && this.#activeBytes >= this.rotateBytes) {
      await this.rotateNow()
    }
  }

  #armRotateTimers() {
    if (this.rotateEveryMs > 0 && !this.rotateTimer) {
      this.rotateTimer = setInterval(() => {
        return this.#enqueue(async () => {
          await this.#flushNow()
          await this.rotateNow()
        })
      }, this.rotateEveryMs)

      if (this.rotateTimer.unref) {
        this.rotateTimer.unref()
      }
    }

    this.#rearmAfterRotate()
  }

  #rearmAfterRotate() {
    if (this.rotateIdleMs > 0) {
      clearTimeout(this.idleTimer)

      this.idleTimer = setTimeout(() => {
        return this.#enqueue(async () => {
          if (Date.now() - this.#lastAppendAt < this.rotateIdleMs - 1) {
            return
          }

          await this.#flushNow()
          await this.rotateNow()
        })
      }, this.rotateIdleMs)

      if (this.idleTimer.unref) {
        this.idleTimer.unref()
      }
    }
  }

  async init() {
    await mkdir(this.csvDir, { recursive: true })
    await mkdir(inflightDirOf(this.csvDir), { recursive: true })
    this.fileHandle = await fsOpen(this.activePath, 'a')
    await this.truncateTail()
    await this.repair()
  }

  /**
   * @param {Buffer | string | object} rec
   * @returns {void}
   */
  append(rec) {
    if (!this.fileHandle) {
      throw new Error('WAL: call init() first')
    }

    if (this.closed) {
      throw new Error('WAL is closed')
    }

    const payload = toBuffer(rec)
    const framed = frame(payload)

    this.batch.push(framed)
    this.#sinceRotateRecords += 1
    this.#lastAppendAt = Date.now()
    this.#armRotateTimers()

    this.batchBytes += framed.length

    if (!this.timer) {
      this.timer = setTimeout(() => this.flush().catch(() => {}), this.flushEveryMs)

      if (this.timer.unref) {
        this.timer.unref()
      }
    }

    if (this.batch.length >= this.flushEveryN || this.batchBytes >= this.flushEveryBytes) {
      this.flush().catch(() => {})
    }

    if (this.rotateEveryRecords > 0 && this.#sinceRotateRecords >= this.rotateEveryRecords) {
      this.#enqueue(async () => {
        await this.#flushNow()
        await this.rotateNow()
      }).catch(() => {})
    }
  }

  /**
   * @returns {Promise<void>}
   */
  async flush() {
    return this.#enqueue(() => this.#flushNow())
  }

  /**
   * @returns {Promise<string>}
   */
  async rotateNow() {
    if (!this.fileHandle) {
      return ''
    }

    if (this.rotating) {
      return ''
    }

    const st = await this.fileHandle.stat().catch(() => null)

    if (st && st.size === 0 && this.batch.length === 0) {
      return ''
    }

    this.rotating = true

    try {
      await this.fileHandle.datasync()
      await this.fileHandle.close()

      const segName = `${this.baseName}.${Date.now()}-${this.#sequence++ & 0xffff}.${this.ext}`
      const segPath = path.join(this.csvDir, segName)

      await rename(this.activePath, segPath)
      await fsyncDir(this.csvDir)
      this.#activeBytes = 0
      this.#sinceRotateRecords = 0
      this.#rearmAfterRotate()

      this.fileHandle = await fsOpen(this.activePath, 'a')
      return segPath
    } finally {
      this.rotating = false
    }
  }

  /**
   */
  async truncateTail() {
    try {
      const size = await validPrefixSize(this.activePath)

      await truncate(this.activePath, size)
    } catch {
      //
    }
  }

  async close() {
    if (this.closed) {
      return
    }

    this.closed = true

    try {
      await this.flush()
    } catch {
      //
    }

    try {
      await this.flushing
    } catch {
      //
    }

    try {
      await this.fileHandle?.datasync()
    } catch {
      //
    }

    try {
      await this.fileHandle?.close()
    } catch {
      //
    }

    if (this.rotateTimer) {
      clearInterval(this.rotateTimer)
    }

    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
    }

    this.fileHandle = null
  }

  /**
   * @returns {Promise<string[]>}
   */
  async listSegments() {
    const entries = await readdir(this.csvDir).catch(() => [])
    const items = []

    for (const name of entries) {
      const m = name.match(this.segRX)

      if (!m) {
        continue
      }

      const ts = Number(m[1])
      const seqMatch = name.match(/-(\d{1,6})\./)
      const seq = seqMatch ? parseInt(seqMatch[1], 10) : 0

      items.push({ name, ts, seq })
    }

    items.sort((a, b) => a.ts - b.ts || a.seq - b.seq)
    return items.map((it) => path.join(this.csvDir, it.name))
  }

  /**
   * @yields
   * @param {string} filePath
   * @param {(string) => Promise<any>} parse
   * @returns {AsyncGenerator<{record: any, raw: Buffer, filePath:string, lineNo: number}>}
   */
  async *replayFile(filePath, parse = JSON.parse) {
    let lineNo = 0

    for await (const payload of readFrames(filePath, 1 << 20)) {
      let record = null

      try {
        record = await parse(payload.toString())
      } catch {
        //
      }

      if (record !== null) {
        lineNo++

        yield { record, raw: payload, filePath, lineNo }
      }
    }
  }

  /**
   * @param {string} filePath
   * @returns {Promise<number>}
   */
  async countRecords(filePath) {
    let count = 0

    // eslint-disable-next-line no-unused-vars
    for await (const _ of readFrames(filePath, 1 << 20)) {
      count++
    }

    return count
  }

  /**
   * @returns {Promise<number>}
   */
  async totalRecords() {
    const segments = await this.listSegments()

    let sum = 0

    for (const p of segments) {
      try {
        sum += await this.countRecords(p)
      } catch {
        //
      }
    }

    return sum
  }

  async repair() {
    const now = Date.now()
    const inflightDir = inflightDirOf(this.csvDir)

    try {
      const files = await readdir(inflightDir)

      for (const file of files) {
        const oldPath = path.join(inflightDir, file)

        try {
          const st = await stat(oldPath)

          if (this.forceRepair || now - st.mtimeMs > this.inflightTtlMs) {
            await rename(oldPath, path.join(this.csvDir, file))
          }
        } catch {
          //
        }
      }
    } catch {
      //
    }
  }

  /**
   * @param {string} segPath
   * @returns {Promise<string>}
   */
  async #claim(segPath) {
    const dst = path.join(inflightDirOf(this.csvDir), path.basename(segPath))

    try {
      await rename(segPath, dst)
      return dst
    } catch {
      return ''
    }
  }

  async #openNextSegment() {
    while (true) {
      if (!this.#segList.length) {
        this.#segList = await this.listSegments()

        if (!this.#segList.length) {
          return false
        }
      }

      const seg = this.#segList.shift()
      const claimedSeg = await this.#claim(seg)

      if (!claimedSeg) {
        continue
      }

      const iterator = this.replayFile(claimedSeg)[Symbol.asyncIterator]()

      this.#current = { seg: claimedSeg, iterator, peek: null }

      return true
    }
  }

  /**
   * @param {object} param
   * @param {number} param.max
   * @param {number} [param.timeoutMs]
   * @returns {Promise<{items: any[], context: object }>}
   */
  async getBatch({ max, timeoutMs }) {
    return this.#mutex.withLock(async () => {
      const started = Date.now()

      if (!this.#current && !(await this.#openNextSegment())) {
        if (timeoutMs > 0) {
          await delay(timeoutMs)
        }

        return { items: [], context: null }
      }

      const items = []

      while (items.length < max) {
        let step

        if (this.#current.peek !== null) {
          step = { value: this.#current.peek, done: false }
          this.#current.peek = null
        } else {
          step = await this.#current.iterator.next()
        }

        const { value, done } = step

        if (done) {
          const context = { seg: this.#current.seg, deleteOnAck: true }

          this.#current = null
          return { items, context }
        }

        let out = value?.record

        if (this.mode === 'string') {
          out = typeof out === 'string' ? out : JSON.stringify(out)
        }

        if (this.mode === 'buffer') {
          out = Buffer.from(typeof out === 'string' ? out : JSON.stringify(out))
        }

        items.push(out)

        if (timeoutMs > 0 && Date.now() - started >= timeoutMs) {
          break
        }
      }

      if (!(timeoutMs > 0 && Date.now() - started >= timeoutMs) && items.length >= max) {
        const next = await this.#current.iterator.next()

        if (next.done) {
          const context = { seg: this.#current.seg, deleteOnAck: true }

          this.#current = null
          return { items, context }
        } else {
          this.#current.peek = next.value
        }
      }

      return { items, context: { seg: this.#current.seg } }
    })
  }

  /**
   * @param {object} ctx
   * @returns {Promise<void>}
   */
  async ack(ctx) {
    if (ctx?.deleteOnAck && ctx?.seg) {
      try {
        await safeUnlink(ctx.seg)
      } catch {
        //
      }
    }
  }

  async totalInFlightRecords() {
    const inflightDir = inflightDirOf(this.csvDir)

    const names = await readdir(inflightDir).catch(() => [])
    let sum = 0

    for (const n of names) {
      try {
        sum += await this.countRecords(path.join(inflightDir, n))
      } catch {
        //
      }
    }

    return sum
  }

  async backlogSize() {
    const total = await this.totalRecords()
    const totalInFlight = await this.totalInFlightRecords()

    return total + totalInFlight
  }
}
