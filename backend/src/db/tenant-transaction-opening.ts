// review:unreviewed

import { escapeLiteral } from 'pg';
import { provenancePrefix } from 'shared/sync/replication-constants';
import { isUuid } from 'shared/utils/entity-id';

// No `#/env` import and no pool: the Yjs relay opens its transactions on its own pool with this text.

/** SQL call that emits a write's JSON provenance into its transaction: CDC records the provenance with each change. */
export const writeProvenanceEmit = (provenance: string): string =>
  `pg_logical_emit_message(true, '${provenancePrefix}', ${escapeLiteral(provenance)})`;

/**
 * Opening text of every tenant transaction, the API's and the Yjs relay's: a new `app.*` policy variable is set here.
 * @throws An organization id that is not a UUID, before a connection is taken: the policy casts the setting to uuid.
 */
export function tenantTransactionOpening(organizationId: string, readOnly: boolean, provenance?: string | null): string {
  if (!isUuid(organizationId)) throw new Error('Tenant transaction rejected: an organization id that is not a UUID');
  return (
    `BEGIN${readOnly ? ' READ ONLY' : ''}; ` +
    `SELECT set_config('app.organization_id', ${escapeLiteral(organizationId)}, true)` +
    (provenance ? `, ${writeProvenanceEmit(provenance)}` : '')
  );
}
