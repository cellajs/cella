// review:unreviewed

import { afterEach, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { mockOrganization } from '#/modules/organization/organization-mocks';
import { createTestOrganization } from './helpers';
import { clearDatabase } from './test-utils';

afterEach(async () => await clearDatabase());

describe('one organization per tenant', () => {
  it('rejects a second organization in the same tenant', async () => {
    const org = await createTestOrganization();

    // An organization's id is its tenant's id, which the first organization already holds.
    const second = mockOrganization();
    await expect(db.insert(organizationsTable).values({ ...second, id: org.id })).rejects.toThrow();
  });

  it('rejects an organization whose id is no tenant id', async () => {
    await expect(db.insert(organizationsTable).values(mockOrganization())).rejects.toThrow();
  });
});
