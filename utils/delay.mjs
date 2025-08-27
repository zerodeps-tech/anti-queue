/**
 * Delay
 * @param {number} minDelay - ms
 * @param {number} [maxDelay] - ms
 * @returns {Promise}
 */
export default function delay(minDelay, maxDelay) {
  const timeout = maxDelay ? ~~(minDelay + (maxDelay - minDelay) * Math.random()) : minDelay

  return new Promise((resolve) => setTimeout(resolve, timeout))
}
