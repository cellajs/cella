// review:unreviewed

import { hierarchy } from 'shared';
import { functionSql, literal, triggerSql } from '#/db/sql-objects';

/** Constraint rejecting membership writes that leave an organization without an admin. */
export const keepOrganizationAdminConstraint = 'memberships_keep_org_admin';

/** The trigger that versions a user's bindings for the membership cache. */
export const bumpBindingsVersionTrigger = 'memberships_bump_bindings_version';

/**
 * Ensures every active organization keeps at least one admin, checked at commit (allowing in-transaction role swaps).
 * Per-organization advisory locks serialize concurrent last-admin removals.
 * @returns Idempotent SQL and the organization's most privileged role.
 * @throws When the organization declares no roles (failing migration generation).
 */
export const keepOrganizationAdminSQL = (): { adminRole: string; sql: string } => {
  const adminRole = hierarchy.getMostPrivilegedRole('organization');
  const name = keepOrganizationAdminConstraint;
  const role = literal(adminRole);

  const body = `BEGIN
  IF OLD.channel_type <> 'organization' OR OLD.role <> ${role} THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.role = ${role} AND NEW.channel_id = OLD.channel_id THEN
    RETURN NULL;
  END IF;
  -- The organization is gone with its memberships, or deleted on its way out: there is nothing left to manage.
  IF NOT EXISTS (
    SELECT 1 FROM public.organizations o JOIN public.tenants t ON t.id = o.tenant_id
    WHERE o.id = OLD.channel_id AND t.status <> 'deleted'
  ) THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(${literal(`${name}:`)} || OLD.channel_id::text, 0));
  IF NOT EXISTS (
    SELECT 1 FROM public.memberships
    WHERE channel_type = 'organization' AND organization_id = OLD.channel_id AND channel_id = OLD.channel_id
      AND role = ${role}
  ) THEN
    RAISE EXCEPTION 'Organization % would be left without an admin', OLD.channel_id
      USING ERRCODE = '23514', CONSTRAINT = ${literal(name)};
  END IF;
  RETURN NULL;
END;`;

  const sql = `${functionSql({ name, returns: 'trigger', language: 'plpgsql', security: 'unpinnedInvoker', body })}
--> statement-breakpoint
${triggerSql({ name, table: 'memberships', event: 'AFTER UPDATE OF role, channel_id OR DELETE', forEach: 'ROW', function: name, deferred: true })}`;

  return { adminRole, sql };
};

/**
 * Any membership write gives its user a new `actors.bindings_version`, the key of the guards' membership cache.
 * A random value never repeats, also after a user id is reused or the database is restored.
 * @returns The idempotent SQL.
 */
export const bumpBindingsVersionSQL = (): string => {
  const name = bumpBindingsVersionTrigger;
  const body = `BEGIN
  UPDATE public.actors SET bindings_version = gen_random_uuid() WHERE id = COALESCE(NEW.user_id, OLD.user_id);
  RETURN NULL;
END;`;

  return `${functionSql({ name, returns: 'trigger', language: 'plpgsql', security: 'unpinnedInvoker', body })}
--> statement-breakpoint
${triggerSql({ name, table: 'memberships', event: 'AFTER INSERT OR UPDATE OR DELETE', forEach: 'ROW', function: name })}`;
};
