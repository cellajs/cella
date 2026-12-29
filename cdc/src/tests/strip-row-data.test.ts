// review:unreviewed

import { getTableName } from 'drizzle-orm';
import { entityIdColumnKey, hierarchy, recordFromKeys, visitorViews } from 'shared';
import { describe, expect, it } from 'vitest';
import { entityTables } from '#/tables';
import { parseMessage } from '../pipeline/parse-message';
import { dmlMessage } from './factories';

const apiKey = {
  id: 'k1',
  organization_id: 'o1',
  created_by: 'p-owner',
  name: 'ci',
  prefix: 'app_sk_live_ab',
  last4: '1234',
  hash: 'sha256-of-the-key',
};
const apiKeyOnTheWire = { id: 'k1', organizationId: 'o1', createdBy: 'p-owner', name: 'ci', prefix: 'app_sk_live_ab', last4: '1234' };

// A column in `secretColumnsByTable` never reaches the API or CDC's log: the handlers strip every row image they hand on.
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

  const shareableTypes = hierarchy.productTypes.filter((type) => visitorViews[type]);

  it.each(shareableTypes)('a share of a row of type %s carries its mark and end, never its sharer', (type) => {
    const unshared = { id: 'r1', organization_id: 'o1', name: 'report', shared: false, shared_by: null, share_ends_at: null };
    const shared = { ...unshared, shared: true, shared_by: 'p-owner', share_ends_at: '2027-01-01T00:00:00.000Z' };
    const result = parseMessage(dmlMessage('update', getTableName(entityTables[type]), shared, unshared));

    // Null for each ancestor id the message lacks, and no key for a channel that is no ancestor
    const noAncestorIds = recordFromKeys(hierarchy.getOrderedAncestors(type).map(entityIdColumnKey), () => null);
    const parsed = { ...noAncestorIds, id: 'r1', organizationId: 'o1', name: 'report' };
    expect(result?.rowData).toEqual({ ...parsed, shared: true, shareEndsAt: '2027-01-01T00:00:00.000Z' });
    expect(result?.oldRowData).toEqual({ ...parsed, shared: false, shareEndsAt: null });
  });

  it('keeps a column named like a secret on a table that declares none', () => {
    const row = { id: 'm1', organization_id: 'org-1', role: 'admin', hash: 'not a secret column here' };
    const result = parseMessage(dmlMessage('insert', 'memberships', row));
    expect(result?.rowData).toEqual({ id: 'm1', organizationId: 'org-1', role: 'admin', hash: 'not a secret column here' });
  });
});
