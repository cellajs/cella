// review status:unreviewed

import { describe, expect, it, vi } from 'vitest';
import { onRowsRemoved, publishRowsRemoved } from '~/query/sync/sync-events';

const removed = {
  productType: 'attachment' as const,
  organizationId: 'org-1',
  channelId: null,
  ids: ['attachment-1'],
  softDeleted: false,
};

describe('syncEvents', () => {
  it('isolates a throwing subscriber, so one consumer cannot break the sync flow', () => {
    const thrower = vi.fn(() => {
      throw new Error('boom');
    });
    const healthy = vi.fn();
    const offThrower = onRowsRemoved(thrower);
    const offHealthy = onRowsRemoved(healthy);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => publishRowsRemoved(removed)).not.toThrow();
    expect(healthy).toHaveBeenCalledOnce();

    consoleError.mockRestore();
    offThrower();
    offHealthy();
  });
});
