// review:unreviewed

import { escapeLiteral } from 'pg';
import { provenancePrefix } from 'shared/sync/replication';

// No `#/env` import and no pool: the Yjs relay opens its transactions on its own pool with this text.

/** Tenant id alphabet: an id outside it never reaches the text that opens a tenant transaction. */
const idAlphabet = /^[a-z0-9-]+$/i;

/** The session variables the RLS policies read. */
export interface TenantSessionVars {
  tenantId: string;
  includeDeleted: boolean;
}

/** SQL call that emits a write's JSON provenance into its transaction: CDC records the provenance with each change. */
export const writeProvenanceEmit = (provenance: string): string =>
  `pg_logical_emit_message(true, '${provenancePrefix}', ${escapeLiteral(provenance)})`;

/**
 * Opening text of every tenant transaction, the API's and the Yjs relay's: a new `app.*` policy variable is set here.
 * @throws A tenant id outside the id alphabet, before a connection is taken.
 */
export function tenantTransactionOpening({ tenantId, includeDeleted }: TenantSessionVars, readOnly: boolean, provenance?: string | null): string {
  // `test` reads a missing id as the text 'undefined', which is inside the alphabet.
  if (typeof tenantId !== 'string' || !idAlphabet.test(tenantId)) throw new Error('Tenant transaction refused: an id outside the id alphabet');
  return (
    `BEGIN${readOnly ? ' READ ONLY' : ''}; ` +
    `SELECT set_config('app.tenant_id', ${escapeLiteral(tenantId)}, true), ` +
    // One of two literals: the text never carries a value a caller passed.
    `set_config('app.include_deleted', ${includeDeleted === true ? "'true'" : "'false'"}, true)` +
    (provenance ? `, ${writeProvenanceEmit(provenance)}` : '')
  );
}
