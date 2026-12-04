import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeOverAndReload } from '~/utils/app-update';
import { blockIdleTakeover, watchForIdleTakeover } from '~/utils/idle-takeover';

vi.mock('~/utils/app-update', () => ({ takeOverAndReload: vi.fn(async () => true) }));

const minute = 60 * 1000;

type LockCallback = (lock: object | null) => unknown;

/** Web Locks as far as the watcher asks: shared holds, and a request for the lock alone that is refused while anything holds it. */
function fakeLocks() {
  let holders = 0;
  return {
    request: async (_name: string, options: { ifAvailable?: boolean }, callback: LockCallback) => {
      if (options.ifAvailable && holders > 0) return callback(null);
      holders += 1;
      try {
        return await callback({});
      } finally {
        holders -= 1;
      }
    },
  };
}

describe('watchForIdleTakeover', () => {
  const reload = vi.fn();
  let locks: ReturnType<typeof fakeLocks>;
  let serviceWorker: EventTarget;
  let stop: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    locks = fakeLocks();
    serviceWorker = new EventTarget();
    vi.stubGlobal('navigator', { locks, serviceWorker });
    vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { reload } }));
    stop = watchForIdleTakeover();
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('takes over once the tab went ten minutes without input, and input starts the wait again', async () => {
    await vi.advanceTimersByTimeAsync(9 * minute);
    window.dispatchEvent(new Event('keydown'));
    await vi.advanceTimersByTimeAsync(9 * minute);
    expect(takeOverAndReload).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(minute);
    expect(takeOverAndReload).toHaveBeenCalledTimes(1);
  });

  it('never takes over while unsaved work is held', async () => {
    const unblock = blockIdleTakeover();
    await vi.advanceTimersByTimeAsync(30 * minute);
    expect(takeOverAndReload).not.toHaveBeenCalled();

    unblock();
    await vi.advanceTimersByTimeAsync(minute);
    expect(takeOverAndReload).toHaveBeenCalledTimes(1);
  });

  it('never takes over while another tab is in use', async () => {
    let leave = () => {};
    const otherTab = locks.request('in-use', {}, () => new Promise<void>((resolve) => (leave = resolve)));
    await vi.advanceTimersByTimeAsync(30 * minute);
    expect(takeOverAndReload).not.toHaveBeenCalled();

    leave();
    await otherTab;
    await vi.advanceTimersByTimeAsync(minute);
    expect(takeOverAndReload).toHaveBeenCalledTimes(1);
  });

  it('reloads with a takeover another tab made, unless this tab is in use', async () => {
    serviceWorker.dispatchEvent(new Event('controllerchange'));
    expect(reload).not.toHaveBeenCalled();

    const unblock = blockIdleTakeover();
    await vi.advanceTimersByTimeAsync(11 * minute);
    serviceWorker.dispatchEvent(new Event('controllerchange'));
    expect(reload).not.toHaveBeenCalled();

    unblock();
    serviceWorker.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
