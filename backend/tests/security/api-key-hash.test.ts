// review:unreviewed

import { hash } from 'node:crypto';
import { nanoid } from 'nanoid';
import { listAttachments } from 'sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { apiKeysTable } from '#/modules/service-accounts/api-keys-db';
import { generateApiKey } from '#/modules/service-accounts/helpers/api-key';
import { adminRole } from '../fixtures';
import { createTestOrganization, expectRejection, maintenanceDb } from '../helpers';
import { bearerHeaders, serviceAccountWithKey } from '../oauth-helpers';
import { createAppClient } from '../test-client';
import { clearSecurityTestData, createFactorOrgUser } from './helpers';

/** Stored hashes are keyed by `DATA_HASH_SECRET`: a key's plain SHA-256 authenticates no service account. */
describe('API key planted in the database', async () => {
  const call = await createAppClient();

  afterEach(async () => await clearSecurityTestData());

  it('must not authenticate a key whose row stores its plain SHA-256', async () => {
    const org = await createTestOrganization();
    const admin = await createFactorOrgUser(org.id, `admin-${nanoid(8)}`, adminRole);
    const { clientId } = await serviceAccountWithKey(org, admin.sessionCookie);

    const { key, parsed } = generateApiKey();
    await maintenanceDb.insert(apiKeysTable).values({
      actorId: clientId,
      organizationId: org.id,
      name: 'planted',
      scopes: ['attachment:read'],
      prefix: parsed.prefix,
      hash: hash('sha256', key),
      last4: parsed.last4,
    });

    const result = await call(listAttachments, { path: { organizationId: org.id }, headers: bearerHeaders(key) });
    await expectRejection(result, 401, 'unauthorized');
    expect(result.error?.reason).toBe('invalid_api_key');
  });
});
