// review status:unreviewed

import { escapeLiteral } from 'pg';
import { activityContextPrefix } from 'shared/sync/replication';

// No `#/env` import and no pool: the Yjs relay opens its transactions on its own pool with this text.

/** Tenant id alphabet: an id outside it never reaches the text that opens a tenant transaction. */
const idAlphabet = /^[a-z0-9-]+$/i;

/** The session variables the RLS policies read. */
export interface TenantSessionVars {
  tenantId: string;
  includeDeleted: boolean;
}

/** SQL call that emits a write's JSON context into its transaction: CDC records the context with each change. */
export const writeContextEmit = (context: string): string => `pg_logical_emit_message(true, '${activityContextPrefix}', ${escapeLiteral(context)})`;

/**
 * Opening text of every tenant transaction, the API's and the Yjs relay's: a new `app.*` policy variable is set here.
 * @throws A tenant id outside the id alphabet, before a connection is taken.
 */
export function tenantTransactionOpening({ tenantId, includeDeleted }: TenantSessionVars, readOnly: boolean, context?: string | null): string {
  // `test` reads a missing id as the text 'undefined', which is inside the alphabet.
  if (typeof tenantId !== 'string' || !idAlphabet.test(tenantId)) throw new Error('Tenant transaction refused: an id outside the id alphabet');
  return (
    `BEGIN${readOnly ? ' READ ONLY' : ''}; ` +
    `SELECT set_config('app.tenant_id', ${escapeLiteral(tenantId)}, true), ` +
    `set_config('app.include_deleted', '${includeDeleted}', true)` +
    (context ? `, ${writeContextEmit(context)}` : '')
  );
}
