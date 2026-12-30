// review:unreviewed

import { faker } from '@faker-js/faker';
import { mockUuid, withFakerSeed } from '#/mocks';

/** An edit of one product row, with the range that holds its seq. */
export const mockStreamChange = (key = 'stream-change:default') =>
  withFakerSeed(key, () => {
    const organizationId = mockUuid();
    const channelId = mockUuid();
    const seq = faker.number.int({ min: 1, max: 500 });
    return {
      action: 'update' as const,
      productType: 'attachment' as const,
      organizationId,
      channelId,
      path: `${organizationId}/${channelId}`,
      range: { afterSeq: seq - 1, untilSeq: seq },
      rows: [{ subjectId: mockUuid(), seq }],
      jitterWindow: 4000,
    };
  });

/** The user's own membership changed: an ephemeral signal to one user. */
export const mockStreamSignal = (key = 'stream-signal:default') =>
  withFakerSeed(key, () => ({
    type: 'membership.changed',
    organizationId: mockUuid(),
    subjectId: mockUuid(),
  }));

/** CDC reads, and 200 streams are open. */
export const mockStreamPing = () => ({ cdcAway: false, reconnectSpreadMs: 3000 });

/** The browser holds a newer session: the client reconnects with that session. */
export const mockStreamError = () => ({ code: 'reconnect' as const, message: 'replaced' });
