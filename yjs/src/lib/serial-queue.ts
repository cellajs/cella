// review:unreviewed

/** FIFO async task queue; task errors are reported to `onError` without blocking subsequent tasks. */
export interface SerialQueue {
  /** Resolves once the task has run (or was skipped because the queue closed). Never rejects. */
  enqueue: (task: () => Promise<void> | void) => Promise<void>;
  /** Drops every task not yet started; running tasks finish. */
  close: () => void;
  readonly closed: boolean;
}

/** Creates a serial async queue that forwards task errors to `onError`. */
export function createSerialQueue(onError: (err: unknown) => void): SerialQueue {
  let tail: Promise<void> = Promise.resolve();
  let closed = false;

  return {
    enqueue(task) {
      if (closed) return Promise.resolve();
      const run = tail.then(async () => {
        if (closed) return;
        try {
          await task();
        } catch (err) {
          onError(err);
        }
      });
      tail = run;
      return run;
    },
    close() {
      closed = true;
    },
    get closed() {
      return closed;
    },
  };
}
