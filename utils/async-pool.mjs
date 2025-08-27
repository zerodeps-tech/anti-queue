export default class AsyncPool {
  constructor(max) {
    this.max = max
    this.running = 0
    this.queue = []
  }

  get full() {
    return this.running >= this.max && this.queue.length === 0
  }

  run(fn) {
    return new Promise((resolve, reject) => {
      const task = async () => {
        this.running++
        try {
          resolve(await fn())
        } catch (e) {
          reject(e)
        } finally {
          this.running--
          this.next()
        }
      }

      this.queue.push(task)
      this.next()
    })
  }

  next() {
    while (this.running < this.max && this.queue.length) {
      this.queue.shift()()
    }
  }

  async drain() {
    if (this.running === 0 && this.queue.length === 0) {
      return
    }

    await new Promise((resolve) => {
      const check = () => (this.running === 0 && this.queue.length === 0 ? resolve() : setTimeout(check, 50))

      check()
    })
  }
}
