// review:unreviewed

import { intervalOf } from '#/db/retention-rules';
import type { SideEffectBlock, SideEffectProducer } from '../types';

/**
 * `remove_due_tenant` is the only delete of a tenant and its organization: the hourly job calls it as the owner, and
 * `runtime_role` holds neither EXECUTE on it nor DELETE on either table.
 * Dueness is read under the row lock: a lost WHERE in the sweep removes no tenant that is not due.
 */
async function run(): Promise<SideEffectBlock> {
  const migrationSql = `-- Tenant removal: remove_due_tenant(id), called by the owner of tenants and organizations
CREATE OR REPLACE FUNCTION public.remove_due_tenant(p_tenant_id varchar) RETURNS boolean
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM 1 FROM public.tenants
  WHERE id = p_tenant_id
    AND ((status = 'deleted' AND status_changed_at < now() - ${intervalOf('deletedDays')}) OR expires_at < now())
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  DELETE FROM public.organizations WHERE tenant_id = p_tenant_id;
  DELETE FROM public.tenants WHERE id = p_tenant_id;
  RETURN true;
END;
$$;
--> statement-breakpoint
ALTER FUNCTION public.remove_due_tenant(varchar) OWNER TO admin_role;`;

  return {
    tag: 'tenant_removal',
    title: 'Tenant removal, remove_due_tenant',
    sql: migrationSql,
    notes: [`Function: remove_due_tenant(varchar) → boolean, deleted tenants after ${intervalOf('deletedDays')}`],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Tenant removal',
  produce: run,
};
