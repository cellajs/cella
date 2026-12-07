import { intervalOf } from '#/db/retention-rules';
import type { SideEffectBlock, SideEffectProducer } from '../types';

/**
 * `remove_due_tenant(id)`: the one delete of a tenant and its organization, for the runtime role holds no DELETE on
 * either table. It runs as `admin_role`, its owner, and deletes only while the tenant is due, its deleted-tenant period
 * or its expiry past, read in the same statement that locks the row. Injected SQL or a lost WHERE in the sweep then
 * removes no tenant that is not due. The period is the config's at generate time, as the retention procedure's are.
 */
async function run(): Promise<SideEffectBlock> {
  const migrationSql = `-- Tenant removal: remove_due_tenant(id), as the owner of tenants and organizations
CREATE OR REPLACE FUNCTION public.remove_due_tenant(p_tenant_id varchar) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM 1 FROM public.tenants
  WHERE id = p_tenant_id
    AND ((status = 'deleted' AND status_changed_at < now() - ${intervalOf('deletedTenantDays')}) OR expires_at < now())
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
ALTER FUNCTION public.remove_due_tenant(varchar) OWNER TO admin_role;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.remove_due_tenant(varchar) FROM PUBLIC;`;

  return {
    tag: 'tenant_removal',
    title: 'Tenant removal, remove_due_tenant',
    sql: migrationSql,
    notes: [`Function: remove_due_tenant(varchar) → boolean, SECURITY DEFINER, deleted tenants after ${intervalOf('deletedTenantDays')}`],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Tenant removal',
  produce: run,
};
