// review:reviewed by:flipvanhaaren (2026-12-16, f5ef1187)

/** A signal follows its write within seconds: one about a write older than these counts as another hand's. */
const keptWrites = 200;

/** The request ids of this browser tab's writes, oldest first. */
const ownWrites = new Set<string>();

/** Notes a write request this browser tab made, by the `X-Request-Id` its response named; nothing without one. */
export function noteOwnWrite(requestId: string | null): void {
  if (!requestId) return;
  ownWrites.add(requestId);
  for (const oldest of ownWrites) {
    if (ownWrites.size <= keptWrites) break;
    ownWrites.delete(oldest);
  }
}

/** Whether a request was a write this browser tab made, whose answer it already holds. */
export function isOwnWrite(requestId: string): boolean {
  return ownWrites.has(requestId);
}
