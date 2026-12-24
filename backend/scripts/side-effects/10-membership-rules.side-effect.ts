// review:unreviewed

import { bumpBindingsVersionSQL, bumpBindingsVersionTrigger, keepOrganizationAdminConstraint, keepOrganizationAdminSQL } from '#/db/membership-rules';
import type { SideEffectBlock } from './combine-side-effects';

/** An organization keeps an admin, and a membership write moves its user's bindings version. */
export function sideEffect(): SideEffectBlock {
  const { adminRole, sql } = keepOrganizationAdminSQL();

  const migrationSql = `-- Membership rules
-- An organization keeps at least one '${adminRole}' membership.

${sql}
--> statement-breakpoint

-- Every membership write gives its user's actors.bindings_version a new value (the membership cache key).

${bumpBindingsVersionSQL()}`;

  return {
    title: 'Membership rules, an organization keeps an admin, bindings versions',
    sql: migrationSql,
    notes: [`Trigger: ${keepOrganizationAdminConstraint} (admin role '${adminRole}')`, `Trigger: ${bumpBindingsVersionTrigger}`],
  };
}
