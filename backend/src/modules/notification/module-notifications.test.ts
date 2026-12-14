// review:unreviewed

import { describe, expect, it } from 'vitest';
import type { ProductModuleConfig } from '#/lib/module';
import type { ModuleNotifications, NotificationSubjectRow } from '#/modules/notification/notification-sources';

/** A subject row of a product that hangs under a host row, e.g. a comment under an item. */
interface ThreadRow extends NotificationSubjectRow {
  hostId: string | null;
}

describe('ModuleNotifications', () => {
  it('types the row readers to the row of the module, with no cast per field', async () => {
    const declaration: ModuleNotifications<ThreadRow> = {
      resolveRecipients: async (_tx, row) => (row.hostId ? [{ userId: row.hostId, kind: 'mention' }] : []),
      resolveContextId: (row) => row.hostId ?? row.id,
    };
    // A product block holds the base type: a declaration typed to its own row fits it.
    const registered: ProductModuleConfig['notifications'] = declaration;

    const row: ThreadRow = { id: 'row-1', createdBy: null, organizationId: 'org-1', hostId: 'host-1' };
    expect(declaration.resolveContextId?.(row)).toBe('host-1');
    expect(registered).toBe(declaration);
  });
});
