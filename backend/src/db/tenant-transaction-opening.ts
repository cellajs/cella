import { escapeLiteral } from 'pg';
import { activityContextPrefix } from 'shared/sync/replication';

// No `#/env` import and no pool: the Yjs relay opens its transactions on its own pool with this text.

/** The alphabet of tenant ids: a value outside it never reaches the text that opens a tenant transaction. */
const idAlphabet = /^[a-z0-9-]+$/i;

/** The session variables the RLS policies read. */
export interface TenantSessionVars {
  tenantId: string;
  includeDeleted: boolean;
}

/** The call that emits a write's context, as JSON text, into its transaction: the CDC worker records it with each of its changes. */
export const writeContextEmit = (context: string): string => `pg_logical_emit_message(true, '${activityContextPrefix}', ${escapeLiteral(context)})`;

/**
 * The opening of a tenant transaction for `transactionOpenedWith`: BEGIN, then the session variables the RLS policies
 * read (tenant id, include_deleted), set transaction-local, and the write's `context` message when one is given, in one
 * round trip. Every tenant transaction, the API's and the Yjs relay's, opens with it: a policy that starts reading a new
 * `app.*` variable changes this alone.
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
