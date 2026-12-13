// review:flipvanhaaren status:reviewed (2026-12-13, 332c12d3)

import { type BenchSeed, insertSeedRows } from '@cellajs/cli/bench';
import type { ListTarget } from '../sync/list-read';
import { attachmentHome, insertHomeChannels, loadtestAttachment } from './attachment.bench';
import { benchUuid, totalUsers } from './ids';
import { deleteBenchTenant, loadtestOrganization, loadtestOrgMembership, upsertBenchTenant } from './organization.bench';

/** The tenant of the large list: a tenant holds one organization. */
const tenantId = 'xblist';
/** The second bench organization. */
const organizationId = benchUuid('organization', 1);
const organization = { id: organizationId, tenantId, name: 'Load Test Large List', slug: 'xbench-large-list' };
/** The organization's one member, a bench user that load scenarios reach only past 1000 VUs. */
const readerUser = totalUsers - 5;
/** Attachments the seed writes into the list. */
const rows = 10_000;
const ids = Array.from({ length: rows }, (_, i) => benchUuid('large-list', i));
const home = attachmentHome(organizationId, 1);

/** The list `full-list-read` reads. */
export const largeList: ListTarget = {
  organizationId,
  organizationPath: `/tenants/${tenantId}/organizations/${organizationId}`,
  ids,
  readerUser,
};

/**
 * A second tenant and organization for `full-list-read`: the first organization keeps the size other scenarios measure.
 * The cleanup of the organization and attachment seeds removes this organization, its channels and its attachments, by bench id.
 */
export default [
  {
    kind: 'custom',
    name: 'large-list',
    order: 80,
    cleanup: ({ client }) => deleteBenchTenant(client, tenantId),
    async seed({ pool, now }) {
      await upsertBenchTenant(pool, tenantId, now);
      await insertSeedRows(pool, 'organizations', [{ ...loadtestOrganization(organization), createdAt: now }]);
      await insertSeedRows(pool, 'memberships', [{ ...loadtestOrgMembership(readerUser, organization), createdAt: now }]);
      await insertHomeChannels(pool, home, tenantId, now);
      const attachments = ids.map((id, i) => ({ ...loadtestAttachment(i, home), id, tenantId, createdAt: now, seq: 0 }));
      await insertSeedRows(pool, 'attachments', attachments);
    },
  },
] satisfies BenchSeed[];
