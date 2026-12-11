// review status:unreviewed

export const waitFor = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const abortable = <T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> => {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
};

export const pause = (ms: number, signal?: AbortSignal) => abortable(ms > 0 ? waitFor(ms) : Promise.resolve(), signal);

/** Time to wait for a step before going on without it; `longWaitMs` when giving up costs the person something. */
export const shortWaitMs = 3000;
export const longWaitMs = 10_000;

export const settleWithin = (ms: number, promise: Promise<unknown>): Promise<boolean> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    const settled = () => {
      clearTimeout(timer);
      resolve(true);
    };
    promise.then(settled, settled);
  });

export const whenVisible = (): Promise<void> =>
  typeof document === 'undefined' || !document.hidden
    ? Promise.resolve()
    : new Promise((resolve) => {
        const onChange = () => {
          if (document.hidden) return;
          document.removeEventListener('visibilitychange', onChange);
          resolve();
        };
        document.addEventListener('visibilitychange', onChange);
      });
