export default class Mutex {
  #tail = Promise.resolve()

  async lock() {
    // eslint-disable-next-line n/no-unsupported-features/es-syntax
    const { promise: next, resolve: release } = Promise.withResolvers()

    const prev = this.#tail

    this.#tail = next

    await prev

    return release
  }

  async withLock(fn) {
    const unlock = await this.lock()

    try {
      return await fn()
    } finally {
      unlock(true)
    }
  }
}
