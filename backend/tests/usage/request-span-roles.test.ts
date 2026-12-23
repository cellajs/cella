// review:unreviewed

import { SpanKind } from '@opentelemetry/api';
import { createOtelSDK } from 'shared/telemetry/otel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminRole, collectingExporter, defaultHeaders, type ExportedSpan } from '../fixtures';
import { createTestOrganization, grantSystemAdmin } from '../helpers';
import { bearerHeaders, serviceAccountWithKey } from '../oauth-helpers';
import { clearSecurityTestData, createFactorOrgUser, createOrgUser } from '../security/helpers';
import { createAppClient } from '../test-client';

type Caller = 'a member' | 'an admin' | 'a system admin who joined' | 'a system admin without a second factor' | 'an API key';

/**
 * A monitor counts an organization's users by the role a request's span records, and tells a system admin's visit by
 * the mark beside it.
 */
describe('the role on a request span', async () => {
  const exported: ExportedSpan[] = [];
  const otel = createOtelSDK({ service: { name: 'test-api' }, traceExporter: collectingExporter(exported) });
  otel.start();
  const { baseApp } = await import('#/routes');
  const requestIds = new Map<Caller, string | null>();

  beforeAll(async () => {
    const call = await createAppClient();
    const org = await createTestOrganization();
    const read = async (caller: Caller, headers: Record<string, string>) => {
      const response = await baseApp.request(`/tenants/${org.tenantId}/organizations/${org.id}/attachments`, { headers });
      expect(response.status).toBe(200);
      requestIds.set(caller, response.headers.get('X-Request-Id'));
    };
    const asUser = ({ sessionCookie }: { sessionCookie: string }) => ({ ...defaultHeaders, Cookie: sessionCookie });

    const admin = await createFactorOrgUser(call, org.tenantId, org.id, 'roles-admin', adminRole);
    const joined = await createFactorOrgUser(call, org.tenantId, org.id, 'roles-joined', adminRole);
    const withoutFactor = await createOrgUser(call, org.tenantId, org.id, 'roles-no-factor', adminRole);
    await grantSystemAdmin(joined);
    await grantSystemAdmin(withoutFactor);

    await read('a member', asUser(await createOrgUser(call, org.tenantId, org.id, 'roles-member')));
    await read('an admin', asUser(admin));
    await read('a system admin who joined', asUser(joined));
    await read('a system admin without a second factor', asUser(withoutFactor));
    await read('an API key', bearerHeaders((await serviceAccountWithKey(org, admin.sessionCookie)).clientSecret));
    await otel.shutdown();
  }, 60_000);

  afterAll(async () => {
    await clearSecurityTestData();
  });

  it.each<[Caller, string[] | undefined, true | undefined]>([
    ['a member', ['member'], undefined],
    ['an admin', ['admin'], undefined],
    ['a system admin who joined', ['admin'], true],
    ['a system admin without a second factor', ['admin'], true],
    ['an API key', undefined, undefined],
  ])('of %s', (caller, roles, systemAdmin) => {
    const id = requestIds.get(caller);
    const span = exported.find(
      ({ kind, attributes }) => kind === SpanKind.SERVER && [attributes['http.response.header.x-request-id']].flat().includes(id ?? ''),
    );
    expect(span?.attributes['organization.id']).toBeDefined();
    expect({ roles: span?.attributes['user.roles'], systemAdmin: span?.attributes['user.system_admin'] }).toEqual({ roles, systemAdmin });
  });
});
