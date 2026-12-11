// review status:unreviewed

import { hierarchy } from 'shared';

/** The constraint that refuses a membership write leaving an organization without an admin. */
export const keepOrganizationAdminConstraint = 'memberships_keep_org_admin';

/** The trigger that versions a user's bindings for the membership cache. */
export const bumpBindingsVersionTrigger = 'memberships_bump_bindings_version';

/** The triggers the membership rules create, each with its function. */
export const membershipRuleTriggers = [
  { tableName: 'memberships', triggerName: keepOrganizationAdminConstraint, functionName: keepOrganizationAdminConstraint },
  { tableName: 'memberships', triggerName: bumpBindingsVersionTrigger, functionName: bumpBindingsVersionTrigger },
];

/**
 * Every organization keeps at least one admin until it or its tenant is deleted, checked at commit: a role swap inside
 * one transaction passes. A lock per organization makes the second of two concurrent last-admin removals see the
 * first's commit and fail.
 * @returns The idempotent SQL, and the admin role it keeps: the organization's most privileged role.
 * @throws When the organization declares no roles, so generating the migration fails.
 */
export const keepOrganizationAdminSQL = (): { adminRole: string; sql: string } => {
  const adminRole = hierarchy.getMostPrivilegedRole('organization');
  const name = keepOrganizationAdminConstraint;

  const sql = `CREATE OR REPLACE FUNCTION ${name}()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.channel_type <> 'organization' OR OLD.role <> '${adminRole}' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.role = '${adminRole}' AND NEW.channel_id = OLD.channel_id THEN
    RETURN NULL;
  END IF;
  -- The organization is gone with its memberships, or deleted on its way out: there is nothing left to manage.
  IF NOT EXISTS (
    SELECT 1 FROM organizations o JOIN tenants t ON t.id = o.tenant_id
    WHERE o.id = OLD.channel_id AND t.status <> 'deleted'
  ) THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('${name}:' || OLD.channel_id::text, 0));
  IF NOT EXISTS (
    SELECT 1 FROM memberships
    WHERE channel_type = 'organization' AND organization_id = OLD.channel_id AND channel_id = OLD.channel_id
      AND role = '${adminRole}'
  ) THEN
    RAISE EXCEPTION 'Organization % would be left without an admin', OLD.channel_id
      USING ERRCODE = '23514', CONSTRAINT = '${name}';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS ${name} ON memberships;
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER ${name}
  AFTER UPDATE OF role, channel_id OR DELETE ON memberships
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ${name}();
`;

  return { adminRole, sql };
};

/**
 * Any membership write gives its user a new `actors.bindings_version`, the key of the guards' membership cache.
 * A random value never repeats, also after a user id is reused or the database is restored.
 * @returns The idempotent SQL.
 */
export const bumpBindingsVersionSQL = (): string => {
  const name = bumpBindingsVersionTrigger;

  return `CREATE OR REPLACE FUNCTION ${name}()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE public.actors SET bindings_version = gen_random_uuid() WHERE id = COALESCE(NEW.user_id, OLD.user_id);
  RETURN NULL;
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS ${name} ON memberships;
--> statement-breakpoint

CREATE TRIGGER ${name}
  AFTER INSERT OR UPDATE OR DELETE ON memberships
  FOR EACH ROW EXECUTE FUNCTION ${name}();
`;
};
