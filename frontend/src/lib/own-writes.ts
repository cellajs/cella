// review:reviewed by:flipvanhaaren (2026-12-16, f5ef1187)

// Ring cap of recent write request ids kept to recognize this browser tab's own signals.
const keptWrites = 200;

const ownWrites = new Set<string>();

/** Records a write's `X-Request-Id` response header for this browser tab. */
export function noteOwnWrite(requestId: string | null): void {
  if (!requestId) return;
  ownWrites.add(requestId);
  for (const oldest of ownWrites) {
    if (ownWrites.size <= keptWrites) break;
    ownWrites.delete(oldest);
  }
}

/** True when `requestId` matches a recent write from this browser tab. */
export function isOwnWrite(requestId: string): boolean {
  return ownWrites.has(requestId);
}
