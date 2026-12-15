// review:reviewed by:flipvanhaaren (2026-12-12, 66ba977c)

import { vi } from 'vitest';

// `console.error` stays intact: real problems must still show in CI.
console.info = vi.fn();
console.debug = vi.fn();
console.log = vi.fn();
console.warn = vi.fn();

// Node 25+ defines a global `localStorage` that zustand persist crashes on unless --localstorage-file is set.
if (typeof window === 'undefined') delete (globalThis as { localStorage?: unknown }).localStorage;

// Neither jsdom nor Node has matchMedia: every query reports no match
globalThis.matchMedia ??= (query: string) =>
  Object.assign(new EventTarget(), { matches: false, media: query, onchange: null, addListener() {}, removeListener() {} });

declare global {
  /** React reads it: `true` says the tests wrap their updates in `act`. */
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
