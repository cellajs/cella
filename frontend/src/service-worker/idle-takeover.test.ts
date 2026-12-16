// review:reviewed by:flipvanhaaren (2026-12-16, 3bdcc9e0)

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const takeOverAndReload = vi.fn(async () => true);
const mayTakeOver = vi.fn(async () => true);
vi.mock('~/service-worker/app-update', () => ({ takeOverAndReload, mayTakeOver }));

const minute = 60 * 1000;

type LockCallback = (lock: object | null) => unknown;

/** Web Locks as far as the watcher uses them. */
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
  let blockIdleTakeover: () => () => void;

  beforeEach(async () => {
    vi.useFakeTimers();
    locks = fakeLocks();
    serviceWorker = new EventTarget();
    vi.stubGlobal('navigator', { locks, serviceWorker });
    vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { reload } }));
    vi.resetModules();
    const idleTakeover = await import('~/service-worker/idle-takeover');
    blockIdleTakeover = idleTakeover.blockIdleTakeover;
    idleTakeover.watchForIdleTakeover();
  });

  afterEach(() => {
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

    // No worker waits any more; offline, the reload would drop stored queries that nothing fills again.
    takeOverAndReload.mockResolvedValue(false);
    mayTakeOver.mockResolvedValueOnce(false);
    unblock();
    await vi.advanceTimersByTimeAsync(minute);
    expect(reload).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(minute);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
