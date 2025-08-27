/**
 * @returns {string}
 */
function timestamp() {
  return new Date(Date.now() + 180 * 60000).toISOString().replace('T', ' ').replace('Z', '')
}

/**
 * @param {...any} args
 * @returns {void}
 */
export function log(...args) {
  return console.log(timestamp(), ...args)
}

/**
 * @param {...any} args
 * @returns {void}
 */
export function err(...args) {
  return console.error(timestamp(), ...args)
}
