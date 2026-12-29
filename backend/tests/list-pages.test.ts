// review:unreviewed

import { eq, inArray, like } from 'drizzle-orm';
import { listAttachments, listInvitations, listSubmissions, listUsers } from 'sdk';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, describe, expect, it } from 'vitest';
import { totalCap } from '#/db/utils/list-total';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { channelCountersTable } from '#/modules/entities/channel-counters-db';
import { submissionsTable } from '#/modules/submissions/submissions-db';
import { adminRole, defaultHeaders } from './fixtures';
import {
  createOrganizationAdminUser,
  createSystemAdminUser,
  createTestOrganization,
  createTestSession,
  createTestUser,
  maintenanceDb,
} from './helpers';
import { cleanupEntityHierarchy, insertAttachmentIn, insertAttachmentsIn, seedAttachmentHome } from './hierarchy-helpers';
import { createInvitation } from './invitations/helpers';
import { clearSecurityTestData, createTestTenant } from './security/helpers';
import { createAppClient, dataOf } from './test-client';
import { setTestConfig } from './test-utils';

setTestConfig({ enabledAuthMethods: ['passkey'] });

/** A list's `totalSize` counts every row, past the page: tables show it as the list's count. */
describe('List pages', async () => {
  const call = await createAppClient();

  afterAll(async () => await clearSecurityTestData());

  it('counts every user, whatever the page size and skip', async () => {
    await clearSecurityTestData();
    const admin = await createSystemAdminUser('total-admin@example.com');
    await createTestUser('total-one@example.com');
    await createTestUser('total-two@example.com');
    const headers = { ...defaultHeaders, Cookie: await createTestSession(admin) };

    for (const query of [
      { maxPageSize: 1, skip: 0 },
      { maxPageSize: 1, skip: 2 },
    ]) {
      const { data } = await call(listUsers, { query, headers });
      expect(data).toMatchObject({ results: [expect.anything()], totalSize: 3 });
    }
  });

  it('counts every pending invitation, whatever the page size and skip', async () => {
    await clearSecurityTestData();
    const organization = await createTestOrganization();
    const admin = await createOrganizationAdminUser('total-org-admin@example.com', organization.id, adminRole);
    for (const email of ['total-a@example.com', 'total-b@example.com', 'total-c@example.com']) {
      await createInvitation({ organization, email, createdBy: admin.id });
    }
    const headers = { ...defaultHeaders, Cookie: await createTestSession(admin) };
    const path = { organizationId: organization.id };

    for (const page of [
      { maxPageSize: 1, skip: 0 },
      { maxPageSize: 1, skip: 2 },
    ]) {
      const query = { channelId: organization.id, channelType: 'organization' as const, ...page };
      const { data } = await call(listInvitations, { path, query, headers });
      expect(data).toMatchObject({ results: [expect.anything()], totalSize: 3 });
    }
  });

  /** Seeds `count` submissions, reads two pages of `pageSize`, and returns a reader and the third page's token. */
  const pagedSubmissions = async (count: number, pageSize: number) => {
    await clearSecurityTestData();
    const admin = await createSystemAdminUser('pages-admin@example.com');
    const headers = { ...defaultHeaders, Cookie: await createTestSession(admin) };
    const emails = Array.from({ length: count }, (_, index) => `paged-${String(index).padStart(2, '0')}@example.com`);
    await maintenanceDb.insert(submissionsTable).values(emails.map((email) => ({ email, kind: 'waitlist' as const })));
    const read = async (pageToken?: string) => {
      const query = { q: 'paged', orderBy: 'email asc' as const, maxPageSize: pageSize, ...(pageToken && { pageToken }) };
      const page = dataOf(await call(listSubmissions, { query, headers }));
      return { emails: page.results.map(({ email }) => email), nextPageToken: page.nextPageToken, positionLost: page.positionLost };
    };
    const first = await read();
    const second = await read(first.nextPageToken);
    expect([...first.emails, ...second.emails]).toEqual(emails.slice(0, 2 * pageSize));
    return { emails, read, token: second.nextPageToken };
  };

  // Rows leaving a page already read made the next page start that many rows late and skip existing rows.
  it('starts the next page after the last row of the previous one when rows before it left the list', async () => {
    const { emails, read, token } = await pagedSubmissions(6, 2);
    await maintenanceDb.delete(submissionsTable).where(inArray(submissionsTable.email, emails.slice(0, 2)));
    expect(await read(token)).toEqual({ emails: emails.slice(4), nextPageToken: undefined, positionLost: undefined });
    await maintenanceDb.delete(submissionsTable).where(inArray(submissionsTable.email, emails));
  });

  // The position holds only when the previous page's last rows sit next to each other, in order, in the look-back.
  it.each([
    ['both left the list', { gone: [2, 3] }, []],
    ['the last one left the list', { gone: [3] }, [4, 5]],
    ['the two swapped places', { renamed: 'paged-03z@example.com' }, [4, 5]],
    ['rows entered before them, past the look-back', { entered: ['paged-00a@example.com', 'paged-00b@example.com', 'paged-00c@example.com'] }, null],
  ] as const)('sets positionLost when the rows the token anchors on: %s', async (_name, write, rest) => {
    const { emails, read, token } = await pagedSubmissions(6, 2);
    if ('gone' in write)
      await maintenanceDb.delete(submissionsTable).where(
        inArray(
          submissionsTable.email,
          write.gone.map((index) => emails[index]),
        ),
      );
    // The z sorts the renamed row after `paged-03` in a collation that skips punctuation.
    if ('renamed' in write)
      await maintenanceDb
        .update(submissionsTable)
        .set({ email: write.renamed })
        .where(inArray(submissionsTable.email, [emails[2]]));
    if ('entered' in write) await maintenanceDb.insert(submissionsTable).values(write.entered.map((email) => ({ email, kind: 'waitlist' as const })));
    const third = await read(token);
    expect(third.positionLost).toBe(true);
    if (rest) expect(third.emails).toEqual(rest.map((index) => emails[index]));
    await maintenanceDb.delete(submissionsTable).where(like(submissionsTable.email, 'paged-%'));
  });

  // Three of the page's rows left and its last row moved two rows on: the next page skips two existing rows.
  it('sets positionLost when rows of the previous page left and its last row moved further on', async () => {
    const { emails, read, token } = await pagedSubmissions(30, 10);
    await maintenanceDb.delete(submissionsTable).where(inArray(submissionsTable.email, emails.slice(10, 13)));
    await maintenanceDb
      .update(submissionsTable)
      .set({ email: 'paged-21z@example.com' })
      .where(inArray(submissionsTable.email, [emails[19]]));
    const third = await read(token);
    expect(third.positionLost).toBe(true);
    expect(third.emails).not.toContain(emails[20]);
    await maintenanceDb.delete(submissionsTable).where(like(submissionsTable.email, 'paged-%'));
  });

  // A total read from the organization's counter, above the real rows, made a paged list loop on one offset until the rate limiter blocked the user.
  it('ends where the rows end, whatever the organization counter holds', async () => {
    const tenant = await createTestTenant('list-pages-counter');
    const organization = tenant.organization;
    const plan = await seedAttachmentHome({ id: organization.id }, tenant.user.id);
    const ids = [generateId(), generateId(), generateId()];
    for (const id of ids) {
      await insertAttachmentIn(plan, { id, createdBy: tenant.user.id });
    }
    const counts = { 'e:c:attachment': 50 };
    await maintenanceDb
      .insert(channelCountersTable)
      .values({ channelId: organization.id, counts })
      .onConflictDoUpdate({ target: channelCountersTable.channelId, set: { counts } });

    const pages: { results: { id: string }[]; nextPageToken?: string; totalSize: number }[] = [];
    let pageToken: string | undefined;
    do {
      const query = { maxPageSize: 2, ...(pageToken && { pageToken }) };
      const result = await call(listAttachments, {
        path: { organizationId: organization.id },
        query,
        headers: { ...defaultHeaders, Cookie: tenant.sessionCookie },
      });
      const page = dataOf(result);
      pages.push(page);
      pageToken = page.nextPageToken;
    } while (pageToken && pages.length < 5);

    expect(pages.map(({ results, totalSize }) => ({ rows: results.length, totalSize }))).toEqual([
      { rows: 2, totalSize: 50 },
      { rows: 1, totalSize: 3 },
    ]);
    expect(pages.flatMap(({ results }) => results.map(({ id }) => id)).sort()).toEqual([...ids].sort());

    await maintenanceDb.delete(attachmentsTable).where(inArray(attachmentsTable.id, ids));
    await maintenanceDb.delete(channelCountersTable).where(eq(channelCountersTable.channelId, organization.id));
    await cleanupEntityHierarchy(maintenanceDb, plan);
  });

  // A list operation that rebuilt its slice dropped the mark: a list above the cap reported 10,000 as its exact total.
  it('marks a total where the count stopped, and gives the last page the exact one', async () => {
    const tenant = await createTestTenant('list-pages-capped');
    const organizationId = tenant.organization.id;
    const plan = await seedAttachmentHome({ id: organizationId }, tenant.user.id);
    await insertAttachmentsIn(plan, totalCap + 3, { createdBy: tenant.user.id, shared: false });

    // The filter keeps the list off the organization's counter
    const read = async (page: { maxPageSize: number; skip: number }) => {
      const result = await call(listAttachments, {
        path: { organizationId },
        query: { shared: 'false', ...page },
        headers: { ...defaultHeaders, Cookie: tenant.sessionCookie },
      });
      const { results, totalSize, totalCapped } = dataOf(result);
      return { rows: results.length, totalSize, totalCapped };
    };
    expect(await read({ maxPageSize: 1, skip: 0 })).toEqual({ rows: 1, totalSize: totalCap, totalCapped: true });
    expect(await read({ maxPageSize: 1, skip: totalCap })).toEqual({ rows: 1, totalSize: totalCap + 2, totalCapped: true });
    expect(await read({ maxPageSize: 5, skip: totalCap + 1 })).toEqual({ rows: 2, totalSize: totalCap + 3, totalCapped: undefined });

    await maintenanceDb.delete(attachmentsTable).where(eq(attachmentsTable.organizationId, organizationId));
    await cleanupEntityHierarchy(maintenanceDb, plan);
  });
});
