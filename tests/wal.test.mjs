import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { open as fsOpen, rm, stat as fsStat } from 'node:fs/promises'
import WAL from '../utils/wal.mjs'
import { makeTmpDir, readDirSafe } from '../utils/fs.mjs'
import delay from '../utils/delay.mjs'

const tmpBase = path.join(os.tmpdir(), 'wal-tests-')

/**
 * @param {Function} fn
 * @param {object} opt
 * @param {number} opt.timeout
 * @param {number} opt.step
 * @returns {Promise<boolean>}
 */
async function waitFor(fn, { timeout = 500, step = 10 } = {}) {
  const start = Date.now()

  while (Date.now() - start < timeout) {
    if (await fn()) {
      return true
    }

    await delay(step)
  }

  return false
}

/**
 * @param {number} len
 * @param {number} crc
 * @returns {Buffer}
 */
function frameHeader(len, crc = 0xdeadbeef) {
  const b = Buffer.allocUnsafe(8)

  b.writeUInt32LE(len, 0)
  b.writeUInt32LE(crc >>> 0, 4)
  return b
}

let tmpDir

beforeEach(async () => {
  tmpDir = await makeTmpDir(tmpBase)
})

afterEach(async () => {
  await rm(tmpDir, { recursive: true, force: true })
})

test('init creates structure and active file; append+flush persists data', async () => {
  const wal = new WAL({
    dir: tmpDir,
    baseName: 'tasks',
    ext: 'seg',
    flushEveryN: 1024,
    flushEveryMs: 5,
    rotateBytes: 0
  })

  await wal.init()

  wal.append({ id: 1, v: 'a' })
  wal.append({ id: 2, v: 'b' })
  await wal.flush()

  const st = await fsStat(path.join(tmpDir, 'tasks.seg'))

  assert.ok(st.size > 0, 'active file should have non-zero size')

  await wal.close()
})

test('rotateNow produces a segment; listSegments returns it in order', async () => {
  const wal = new WAL({
    dir: tmpDir,
    baseName: 'tasks',
    ext: 'seg',
    flushEveryN: 1,
    rotateBytes: 0
  })

  await wal.init()

  for (let i = 0; i < 5; i++) {
    wal.append({ id: i, v: `x${i}` })
  }

  await wal.flush()

  const segPath = await wal.rotateNow()

  assert.ok(segPath.endsWith('.seg'), 'segment file created')

  const segments = await wal.listSegments()

  assert.equal(segments.length, 1, 'exactly one segment should exist')

  await wal.close()
})

test('replayFile yields JSON records in order', async () => {
  const wal = new WAL({
    dir: tmpDir,
    baseName: 'tasks',
    ext: 'seg',
    flushEveryN: 1,
    rotateBytes: 0
  })

  await wal.init()

  const records = Array.from({ length: 10 }, (_, i) => ({ id: i + 1 }))

  for (const r of records) {
    wal.append(r)
  }

  await wal.flush()

  const segPath = await wal.rotateNow()

  const seen = []

  for await (const item of wal.replayFile(segPath)) {
    seen.push(item.record)
  }

  assert.deepEqual(seen, records, 'replayFile should read back same records')

  await wal.close()
})

test('fetch/ack moves segment to inflight and deletes on ack', async () => {
  const wal = new WAL({
    dir: tmpDir,
    baseName: 'tasks',
    ext: 'seg',
    flushEveryN: 1,
    rotateBytes: 0
  })

  await wal.init()

  const N = 7

  for (let i = 0; i < N; i++) {
    wal.append({ id: i + 1 })
  }

  await wal.flush()
  await wal.rotateNow()

  const { items, context } = await wal.getBatch({ max: 100 })

  assert.ok(context?.seg, 'context.seg should be set')
  assert.equal(items.length, N, 'fetch should return all records from a segment')
  assert.equal(context?.deleteOnAck ?? false, true, 'segment should be deletable on ack')

  const inflightDir = path.join(tmpDir, '.inflight')
  const beforeAck = await readDirSafe(inflightDir)

  assert.equal(beforeAck.length, 1, '.inflight should contain claimed segment')

  await wal.ack(context)

  const afterAck = await readDirSafe(inflightDir)

  assert.equal(afterAck.length, 0, '.inflight should be empty after ack')

  await wal.close()
})

test('totalRecords counts pending segments; totalInFlightRecords counts inflight', async () => {
  const wal = new WAL({
    dir: tmpDir,
    baseName: 'tasks',
    ext: 'seg',
    flushEveryN: 1,
    rotateBytes: 0
  })

  await wal.init()

  const N = 12

  for (let i = 0; i < N; i++) {
    wal.append({ id: i + 1 })
  }

  await wal.flush()
  await wal.rotateNow()

  const totalPending = await wal.totalRecords()

  assert.equal(totalPending, N, 'totalRecords should equal number of items in segments')

  const { items, context } = await wal.getBatch({ max: N })

  assert.equal(items.length, N)

  const totalInflight = await wal.totalInFlightRecords()

  assert.equal(totalInflight, N, 'totalInFlightRecords should match N while segment is in inflight')

  await wal.ack(context)

  const afterInflight = await wal.totalInFlightRecords()

  assert.equal(afterInflight, 0, 'totalInFlightRecords should be 0 after ack')

  await wal.close()
})

test('mode=string returns strings', async () => {
  const ws = new WAL({
    dir: path.join(tmpDir, 's'),
    baseName: 'tasks',
    ext: 'seg',
    flushEveryN: 1,
    rotateBytes: 0,
    mode: 'string'
  })

  await ws.init()
  ws.append({ a: 1 })
  await ws.flush()
  await ws.rotateNow()

  const res = await ws.getBatch({ max: 10 })

  assert.equal(typeof res.items[0], 'string', 'string mode should return strings')
  await ws.ack(res.context)
  await ws.close()
})

test('mode=buffer returns Buffers', async () => {
  const wb = new WAL({
    dir: path.join(tmpDir, 'b'),
    baseName: 'tasks',
    ext: 'seg',
    flushEveryN: 1,
    rotateBytes: 0,
    mode: 'buffer'
  })

  await wb.init()
  wb.append({ a: 2 })
  await wb.flush()
  await wb.rotateNow()

  const res = await wb.getBatch({ max: 10 })

  assert.ok(Buffer.isBuffer(res.items[0]), 'buffer mode should return Buffers')
  await wb.ack(res.context)
  await wb.close()
})

test('auto-rotation by size (rotateBytes) creates segments during flush', async () => {
  const wal = new WAL({
    dir: tmpDir,
    baseName: 'tasks',
    ext: 'seg',
    flushEveryN: 256,
    flushEveryBytes: 1 << 10, // 1KB
    flushEveryMs: 50,
    rotateBytes: 2 << 10 // 2KB
  })

  await wal.init()

  for (let i = 0; i < 100; i++) {
    wal.append({ i, s: 'x'.repeat(200) })
  }

  await wal.flush()

  const segments = await wal.listSegments()

  assert.ok(segments.length >= 1, 'auto-rotation should produce at least one segment')

  await wal.close()
})

test('truncateTail removes a trailing partial frame on init', async () => {
  const wal = new WAL({
    dir: tmpDir,
    baseName: 'tasks',
    ext: 'seg',
    flushEveryN: 1,
    rotateBytes: 0
  })

  await wal.init()
  wal.append({ ok: true })
  await wal.flush()
  await wal.close()

  const activePath = path.join(tmpDir, 'tasks.seg')
  const fh = await fsOpen(activePath, 'a')

  try {
    const bogusLen = 64
    const hdr = frameHeader(bogusLen, 0x11111111)

    await fh.write(hdr)
    await fh.write(Buffer.alloc(10, 0x5a)) // меньше declared length -> обрывок
  } finally {
    await fh.close()
  }

  const wal2 = new WAL({
    dir: tmpDir,
    baseName: 'tasks',
    ext: 'seg',
    flushEveryN: 1,
    rotateBytes: 0
  })

  await wal2.init()

  const st = await fsStat(activePath)

  assert.ok(st.size > 0, 'active should still contain the valid frame(s)')
  await wal2.close()
})

test('fetch respects timeout when no segments are present', async () => {
  const wal = new WAL({
    dir: tmpDir,
    baseName: 'tasks',
    ext: 'seg',
    flushEveryN: 1,
    rotateBytes: 0
  })

  await wal.init()

  const t0 = Date.now()
  const { items, context } = await wal.getBatch({ max: 10, timeoutMs: 50 })
  const t1 = Date.now()

  assert.equal(items.length, 0)
  assert.equal(context, null)
  assert.ok(t1 - t0 >= 45, 'fetch should wait close to timeoutMs when empty')

  await wal.close()
})

test('rotateEveryMs creates segments periodically', async () => {
  const wal = new WAL({
    dir: path.join(tmpDir, 'timed'),
    baseName: 'tasks',
    ext: 'seg',
    flushEveryN: 1,
    rotateBytes: 0,
    rotateEveryMs: 40,
    flushEveryMs: 5
  })

  await wal.init()
  wal.append({ t: 1 })
  await wal.flush()

  const ok = await waitFor(
    async () => {
      const segments = await wal.listSegments()

      return segments.length >= 1
    },
    { timeout: 600, step: 20 }
  )

  assert.ok(ok, 'time-based rotation should create a segment within ~600ms')

  await wal.close()
})

test('rotateIdleMs rotates shortly after last append', async () => {
  const wal = new WAL({
    dir: path.join(tmpDir, 'idle'),
    baseName: 'tasks',
    ext: 'seg',
    flushEveryN: 1,
    rotateBytes: 0,
    rotateIdleMs: 50,
    flushEveryMs: 5
  })

  await wal.init()
  wal.append({ t: 'idle1' })
  await wal.flush()

  const ok = await waitFor(
    async () => {
      const segments = await wal.listSegments()

      return segments.length >= 1
    },
    { timeout: 400, step: 10 }
  )

  assert.ok(ok, 'idle rotation should create a segment soon after append')

  await wal.close()
})

test('rotateEveryRecords triggers rotation after exact count', async () => {
  const wal = new WAL({
    dir: path.join(tmpDir, 'records'),
    baseName: 'tasks',
    ext: 'seg',
    flushEveryN: 1,
    rotateBytes: 0,
    rotateEveryRecords: 3,
    flushEveryMs: 5
  })

  await wal.init()

  wal.append({ a: 1 })
  wal.append({ a: 2 })
  wal.append({ a: 3 })
  await wal.flush()

  const ok = await waitFor(
    async () => {
      const segments = await wal.listSegments()

      return segments.length >= 1
    },
    { timeout: 400, step: 10 }
  )

  assert.ok(ok, 'records-based rotation should create a segment after 3 appends')
  await wal.close()
})

test('listSegments sorts by timestamp then seq', async () => {
  const wal = new WAL({
    dir: path.join(tmpDir, 'order'),
    baseName: 'tasks',
    ext: 'seg',
    flushEveryN: 1,
    rotateBytes: 0
  })

  await wal.init()

  wal.append({ i: 1 })
  await wal.flush()
  await wal.rotateNow()

  wal.append({ i: 2 })
  await wal.flush()
  await wal.rotateNow()

  wal.append({ i: 3 })
  await wal.flush()
  await wal.rotateNow()

  const segments = await wal.listSegments()

  assert.equal(segments.length, 3)
  const names = segments.map((p) => path.basename(p))
  const sorted = [...names].sort((a, b) => {
    const ma = a.match(/\.([0-9]{6,})(?:-([0-9]{1,6}))?\.seg$/)
    const mb = b.match(/\.([0-9]{6,})(?:-([0-9]{1,6}))?\.seg$/)
    const ta = Number(ma?.[1] ?? 0),
      tb = Number(mb?.[1] ?? 0)
    const sa = Number(ma?.[2] ?? 0),
      sb = Number(mb?.[2] ?? 0)

    return ta - tb || sa - sb
  })

  assert.deepEqual(names, sorted, 'segments must be ordered by (ts, seq)')
  await wal.close()
})

test('close() cancels timers (no new segments after close)', async () => {
  const wal = new WAL({
    dir: path.join(tmpDir, 'close-timers'),
    baseName: 'tasks',
    ext: 'seg',
    flushEveryN: 1,
    rotateBytes: 0,
    rotateEveryMs: 30,
    rotateIdleMs: 30
  })

  await wal.init()
  wal.append({ x: 1 })
  await wal.flush()
  await wal.close()

  const before = await readDirSafe(path.join(tmpDir, 'close-timers'))

  await delay(120)
  const after = await readDirSafe(path.join(tmpDir, 'close-timers'))

  const beforeSegs = before.filter((n) => n.endsWith('.seg') && n !== 'tasks.seg')
  const afterSegs = after.filter((n) => n.endsWith('.seg') && n !== 'tasks.seg')

  assert.equal(afterSegs.length, beforeSegs.length, 'no new segments after close')
})
