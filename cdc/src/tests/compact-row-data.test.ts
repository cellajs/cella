import { getTableName } from 'drizzle-orm';
import { appConfig, visitorViews } from 'shared';
import { describe, expect, it } from 'vitest';
import { entityTables } from '#/tables';
import { parseMessage } from '../pipeline/parse-message';
import { dmlMessage } from './factories';

const apiKey = { id: 'k1', tenant_id: 't1', created_by: 'p-owner', name: 'ci', prefix: 'app_sk_live_ab', last4: '1234', hash: 'sha256-of-the-key' };
const apiKeyOnTheWire = { id: 'k1', tenantId: 't1', createdBy: 'p-owner', name: 'ci', prefix: 'app_sk_live_ab', last4: '1234' };

// The handlers compact every row image they emit, so a column in `secretColumns` (backend/src/db/secret-columns.ts)
// never reaches the backend or the worker's log.
describe('parseMessage strips secret columns from the row images the handlers emit', () => {
  it('an api_key update carries the hash in neither image, and keeps the other columns', () => {
    const result = parseMessage(dmlMessage('update', 'api_keys', { ...apiKey, name: 'ci renamed' }, apiKey));

    expect(result?.rowData).toEqual({ ...apiKeyOnTheWire, name: 'ci renamed' });
    expect(result?.oldRowData).toEqual(apiKeyOnTheWire);
  });

  it('an oauth_client insert and an api_key delete drop the secret column', () => {
    const insert = parseMessage(dmlMessage('insert', 'oauth_clients', { id: 'c1', name: 'Portfolio', created_by: 'p-admin', secret_hash: 'sha256' }));
    expect(insert?.rowData).toEqual({ id: 'c1', name: 'Portfolio', createdBy: 'p-admin' });

    const deletion = parseMessage(dmlMessage('delete', 'api_keys', apiKey));
    expect(deletion?.rowData).toEqual(apiKeyOnTheWire);
  });

  const shareableTables = appConfig.productEntityTypes.filter((type) => visitorViews[type]).map((type) => getTableName(entityTables[type]));

  it.each(shareableTables)('a share of a row of %s carries its mark and end, never its code or its sharer', (table) => {
    const unshared = { id: 'r1', tenant_id: 't1', name: 'report', share_code: null, shared: false, shared_by: null, share_ends_at: null };
    const shared = { ...unshared, share_code: '4k2v9q7m1x0b', shared: true, shared_by: 'p-owner', share_ends_at: '2027-01-01T00:00:00.000Z' };
    const result = parseMessage(dmlMessage('update', table, shared, unshared));

    expect(result?.rowData).toEqual({ id: 'r1', tenantId: 't1', name: 'report', shared: true, shareEndsAt: '2027-01-01T00:00:00.000Z' });
    expect(result?.oldRowData).toEqual({ id: 'r1', tenantId: 't1', name: 'report', shared: false, shareEndsAt: null });
  });

  it('keeps a column named like a secret on a table that declares none', () => {
    const row = { id: 'm1', organization_id: 'org-1', role: 'admin', hash: 'not a secret column here' };
    const result = parseMessage(dmlMessage('insert', 'memberships', row));
    expect(result?.rowData).toEqual({ id: 'm1', organizationId: 'org-1', role: 'admin', hash: 'not a secret column here' });
  });
});
