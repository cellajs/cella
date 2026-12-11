// review status:unreviewed

import { vi } from 'vitest';

// Import this before query-client.ts, which reads navigator.onLine and adds the online listeners when it loads.
// `setTimeout` reads the global at call time: fake timers then drive the idle fallback of `scheduleIdle`.
vi.stubGlobal('window', {
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  setTimeout: (callback: () => void, ms?: number) => setTimeout(callback, ms),
});
// Base UI's toast module lowercases navigator.userAgent when it loads, so the stub carries one.
vi.stubGlobal('navigator', { onLine: true, userAgent: '' });
vi.mock('~/query/on-error', () => ({ onError: vi.fn() }));

/** An in-memory `localStorage` for a module that reads it itself: node tests run without one. */
export function stubLocalStorage(): void {
  const items = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  });
}
