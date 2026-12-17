// review:unreviewed

import { eq } from 'drizzle-orm';
import type { TestEntityHierarchyPlan } from 'shared/testing/entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import { createTestOrganization, createTestUser, maintenanceDb } from './helpers';
import { insertAttachmentIn, seedAttachmentHome } from './hierarchy-helpers';
import { clearDatabase } from './test-utils';

afterEach(async () => await clearDatabase());

describe('attachment numbers', () => {
  let organization: OrganizationModel;
  let userId: string;
  let plan: TestEntityHierarchyPlan;

  beforeEach(async () => {
    organization = await createTestOrganization();
    userId = (await createTestUser(`files-${generateId().slice(-8)}@cella.test`)).id;
    plan = await seedAttachmentHome(organization, userId);
  });

  const insertFile = async () => {
    const id = generateId();
    await insertAttachmentIn(plan, { id, tenantId: organization.tenantId, createdBy: userId, name: 'report.pdf', filename: 'report.pdf' });
    return id;
  };

  const numberOf = async (id: string) =>
    (await maintenanceDb.select({ number: attachmentsTable.number }).from(attachmentsTable).where(eq(attachmentsTable.id, id)))[0].number;

  it('numbers files per home channel from 1, in insert order', async () => {
    const first = await insertFile();
    const second = await insertFile();

    expect([await numberOf(first), await numberOf(second)]).toEqual([1, 2]);
  });
});
