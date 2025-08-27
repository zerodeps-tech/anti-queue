import { execSync } from 'node:child_process'

/**
 * @param {string} cmd
 * @returns {string}
 */
export function execSafe(cmd) {
  try {
    return execSync(cmd, { encoding: 'utf8' })
  } catch {
    return ''
  }
}
