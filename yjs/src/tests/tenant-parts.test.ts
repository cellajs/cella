// review:unreviewed

import { afterEach, describe, expect, it, vi } from 'vitest';
import { type MockWebSocket, mockWebSocket, storageMock } from './helpers';

vi.mock('../data/storage', () => storageMock());
vi.mock('../collab/compaction', () => ({ compactDocument: vi.fn() }));
// A whole of 1000 unsent bytes: each tenant's part is 750.
vi.mock('../constants', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../constants')>();
  return { ...actual, resourceLimits: { ...actual.resourceLimits, relay: { ...actual.resourceLimits.relay, maxUnsentBytes: 1000 } } };
});

const { sendFrame } = await import('../collab/sessions');
const { heldBy, releaseSocket, takeSocket } = await import('../collab/tenant-parts');

const taken: [string, MockWebSocket][] = [];
afterEach(() => {
  for (const [tenantId, ws] of taken.splice(0)) releaseSocket(tenantId, ws);
});

/** An open socket of the tenant whose peer reads nothing until `drain`. */
function stalledSocket(tenantId: string): MockWebSocket {
  const ws = mockWebSocket({ holds: true });
  takeSocket(tenantId, ws);
  taken.push([tenantId, ws]);
  return ws;
}

const frame = (bytes: number) => new Uint8Array(bytes);

describe('unsent bytes', () => {
  it("must not let one tenant's unsent bytes pass its part: its largest holder is ended, the receiver gets the frame", () => {
    const stalled = stalledSocket('tenant-a');
    const reader = stalledSocket('tenant-a');
    sendFrame('tenant-a', stalled, frame(700));

    sendFrame('tenant-a', reader, frame(100));

    expect(stalled.terminated).toBe(true);
    expect(reader.terminated).toBe(false);
    expect(reader.sent).toHaveLength(1);
  });

  it("must not let a tenant within its part crowd out another at the relay's whole: the tenant that holds most loses its largest socket", () => {
    const [a1, a2] = [stalledSocket('tenant-a'), stalledSocket('tenant-a')];
    const [b1, b2] = [stalledSocket('tenant-b'), stalledSocket('tenant-b')];
    sendFrame('tenant-a', a1, frame(300));
    sendFrame('tenant-a', a2, frame(300));
    sendFrame('tenant-b', b1, frame(350));

    sendFrame('tenant-b', b2, frame(100));

    // tenant-b's socket holds more than any of tenant-a's, and keeps it.
    expect([a1.terminated, a2.terminated, b1.terminated]).toEqual([true, false, false]);
    expect(b2.sent).toHaveLength(1);
  });

  it('must not keep bytes charged once they left or their socket closed, nor give them back twice', () => {
    const drained = stalledSocket('tenant-a');
    const closed = stalledSocket('tenant-a');
    sendFrame('tenant-a', drained, frame(700));
    drained.drain();
    sendFrame('tenant-a', closed, frame(700));
    // As the socket's close does; ws runs a closed socket's send callbacks after it.
    releaseSocket('tenant-a', closed);
    closed.drain();

    expect(drained.terminated).toBe(false);
    expect(heldBy('tenant-a')).toEqual({ sockets: 1, queuedBytes: 0, unsentBytes: 0 });
  });
});
