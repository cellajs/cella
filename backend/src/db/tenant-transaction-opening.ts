// review:unreviewed

import { escapeLiteral } from 'pg';
import { provenancePrefix } from 'shared/sync/replication';
import { tenantIdPattern } from 'shared/utils/nanoid';

// No `#/env` import and no pool: the Yjs relay opens its transactions on its own pool with this text.

/** SQL call that emits a write's JSON provenance into its transaction: CDC records the provenance with each change. */
export const writeProvenanceEmit = (provenance: string): string =>
  `pg_logical_emit_message(true, '${provenancePrefix}', ${escapeLiteral(provenance)})`;

/**
 * Opening text of every tenant transaction, the API's and the Yjs relay's: a new `app.*` policy variable is set here.
 * @throws A tenant id outside `tenantIdPattern`, before a connection is taken.
 */
export function tenantTransactionOpening(tenantId: string, readOnly: boolean, provenance?: string | null): string {
  // `test` reads a missing id as the text 'undefined', which the pattern matches.
  if (typeof tenantId !== 'string' || !tenantIdPattern.test(tenantId)) throw new Error('Tenant transaction refused: an id outside the id alphabet');
  return (
    `BEGIN${readOnly ? ' READ ONLY' : ''}; ` +
    `SELECT set_config('app.tenant_id', ${escapeLiteral(tenantId)}, true)` +
    (provenance ? `, ${writeProvenanceEmit(provenance)}` : '')
  );
}
