/**
 * Runs at most `max` tasks at once and queues the rest. A queue that is full drops its
 * oldest waiting task: that task never starts, and its caller gets `dropped()` instead.
 */
export class Limiter {
  private active = 0;
  private readonly queue: Array<{ start: () => void; drop: () => void }> = [];

  constructor(
    private readonly max: number,
    private readonly queueCap: number,
  ) {}

  run<T>(task: () => Promise<T>, dropped: () => T): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const item = {
        start: () => {
          this.active++;
          (async () => task())()
            .then(resolve, reject)
            .finally(() => {
              this.active--;
              this.queue.shift()?.start();
            });
        },
        drop: () => resolve(dropped()),
      };
      if (this.active < this.max) {
        item.start();
        return;
      }
      if (this.queue.length >= this.queueCap) this.queue.shift()?.drop();
      this.queue.push(item);
    });
  }

  get waiting(): number {
    return this.queue.length;
  }

  get running(): number {
    return this.active;
  }
}
