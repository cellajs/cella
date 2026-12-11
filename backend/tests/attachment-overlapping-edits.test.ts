// review status:unreviewed

import { eq } from 'drizzle-orm';
import { updateAttachment } from 'sdk';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { mockStxFor } from '#/schemas/sync-transaction-mocks';
import { defaultHeaders } from './fixtures';
import { adminDb } from './helpers';
import { clearSecurityTestData, createTestTenant, type TestTenant } from './security/helpers';
import { holdAttachmentRow, lockWaiters, seedAttachment } from './security/yjs-helpers';
import { createAppClient } from './test-client';
import { setTestConfig } from './test-utils';

setTestConfig({ enabledAuthMethods: ['passkey'] });

const description = (text: string) =>
  JSON.stringify([{ id: generateId(), type: 'paragraph', props: {}, content: [{ type: 'text', text, styles: {} }], children: [] }]);

type Edited = { stx: { fieldTimestamps: Record<string, string> } };

/** Two overlapping updates of one row must not drop each other's field timestamps, which decide which edit wins. */
describe('Overlapping edits of one attachment', async () => {
  const call = await createAppClient();
  let tenant: TestTenant;
  const removals: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    tenant = await createTestTenant(call, 'overlapping-edits');
  });

  afterAll(async () => {
    for (const remove of removals) await remove();
    await clearSecurityTestData();
  });

  const edit = (id: string, field: 'name' | 'description', value: string) =>
    call(updateAttachment, {
      path: { organizationId: tenant.organization.id, tenantId: tenant.tenantId, attachmentId: id },
      body: { ops: { [field]: value }, stx: mockStxFor(field) },
      headers: { ...defaultHeaders, Cookie: tenant.sessionCookie },
    });

  it('stores the field timestamp of each of two edits that arrive while the row is held', async () => {
    const attachment = await seedAttachment(tenant, { description: description('before') });
    removals.push(attachment.remove);

    // Each edit reads the row only once it holds the lock: the second merges with what the first stored.
    const holder = await holdAttachmentRow(attachment.id);
    const renaming = edit(attachment.id, 'name', 'renamed');
    const describing = edit(attachment.id, 'description', description('after'));
    await lockWaiters(2);
    holder.release();
    const [renamed, described] = await Promise.all([renaming, describing]);
    await holder.done;

    expect(renamed.response.status).toBe(200);
    expect(described.response.status).toBe(200);

    const [stored] = await adminDb
      .select({ name: attachmentsTable.name, stx: attachmentsTable.stx })
      .from(attachmentsTable)
      .where(eq(attachmentsTable.id, attachment.id));
    expect(stored.name).toBe('renamed');
    expect(stored.stx?.fieldTimestamps.name).toBe((renamed.data as Edited).stx.fieldTimestamps.name);
    expect(stored.stx?.fieldTimestamps.description).toBe((described.data as Edited).stx.fieldTimestamps.description);
  });
});
