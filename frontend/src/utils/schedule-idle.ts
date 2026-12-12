// review:flipvanhaaren status:reviewed (2026-12-12, 21efde96)

const hasIdleCallback = typeof requestIdleCallback === 'function';

/** In Safari, which lacks `requestIdleCallback`, the callback runs after the full `timeoutMs`. */
export const scheduleIdle = (callback: () => void, timeoutMs: number) =>
  hasIdleCallback ? requestIdleCallback(callback, { timeout: timeoutMs }) : window.setTimeout(callback, timeoutMs);

export const cancelIdle = (handle: number) => {
  if (hasIdleCallback) cancelIdleCallback(handle);
  else window.clearTimeout(handle);
};
