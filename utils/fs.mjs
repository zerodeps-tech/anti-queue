import fs, { constants, mkdirSync } from 'node:fs'
import { mkdir, mkdtemp, open as openFile, readdir, stat } from 'node:fs/promises'
import { unlink } from 'fs/promises'
import path from 'node:path'
import readline from 'node:readline'

/**
 * @param {string} targetPath
 * @returns {void}
 */
export async function ensureDIRSync(targetPath) {
  const dir = targetPath.endsWith(path.sep) ? targetPath : path.dirname(targetPath)

  mkdirSync(dir, { recursive: true })
}

/**
 * @param {string} targetPath
 * @returns {Promise<void>}
 */
export async function ensureDIR(targetPath) {
  const dir = targetPath.endsWith(path.sep) ? targetPath : path.dirname(targetPath)

  await mkdir(dir, { recursive: true })
}

/**
 * @param {string} path
 * @returns {Promise<number>}
 */
export async function safeSize(path) {
  try {
    return (await stat(path)).size
  } catch {
    return 0
  }
}

/**
 * @param {string} path
 * @param {number|string} [flags]
 * @param {number} [mode]
 * @returns {Promise<FileHandle|null>}
 */
export async function safeOpen(path, flags, mode) {
  try {
    return await openFile(path, flags, mode)
  } catch {
    return null
  }
}

/**
 * @param {string} dirPath
 * @returns {Promise<void>}
 */
export async function fsyncDir(dirPath) {
  try {
    const dirHandle = await safeOpen(dirPath, constants.O_RDONLY)

    if (!dirHandle) {
      return
    }

    try {
      await dirHandle.sync()
    } finally {
      await dirHandle.close()
    }
  } catch {
    //
  }
}

/**
 * @param {string} activePath
 * @returns {Promise<FileHandle>}
 */
export async function openForAppend(activePath) {
  return openFile(activePath, constants.O_CREAT | constants.O_APPEND | constants.O_WRONLY, 0o644)
}

/**
 * @param {string} filePath
 * @returns {Promise<void>}
 */
export async function truncateToLastNewline(filePath) {
  const size = await safeSize(filePath)

  if (!size) {
    return
  }

  const fileHandle = await safeOpen(filePath, constants.O_RDWR)

  if (!fileHandle) {
    return
  }

  try {
    const chunkSize = Math.min(512 * 1024, size)
    const start = size - chunkSize
    const buf = Buffer.alloc(chunkSize)

    await fileHandle.read(buf, 0, chunkSize, start)

    const lastNL = buf.lastIndexOf(0x0a) // '\n'

    if (lastNL === -1) {
      return
    }

    const cutPos = start + lastNL + 1

    if (cutPos < size) {
      await fileHandle.truncate(cutPos)
      await fileHandle.sync()
    }
  } finally {
    await fileHandle.close()
  }
}

/**
 * @param {string} filePath
 * @returns {Promise<void>}
 */
export async function safeUnlink(filePath) {
  try {
    await unlink(filePath)
  } catch (e) {
    if (!e || e.code !== 'ENOENT') {
      throw e
    }
  }
}

/**
 * @param {string} dir
 * @returns {Promise<string[]>}
 */
export async function readDirSafe(dir) {
  try {
    return await readdir(dir)
  } catch {
    return []
  }
}

/**
 * @param {string} base
 * @returns {Promise<string>}
 */
export async function makeTmpDir(base) {
  return await mkdtemp(base)
}

/**
 * @param {string} file
 * @param {(object) => void} onLine
 * @returns {Promise<void>}
 */
export async function streamJsonLines(file, onLine) {
  const rl = readline.createInterface({
    input: fs.createReadStream(file, { encoding: 'utf8' }),
    crlfDelay: Infinity
  })

  for await (const line of rl) {
    if (!line || line[0] !== '{') {
      continue
    }

    try {
      onLine(JSON.parse(line))
    } catch (e) {
      console.error(line, e)
    }
  }
}
