import { createEntityHierarchy, createRoleRegistry, type EntityType } from 'shared';
import { config } from 'shared/config/config.default';
import { configModes } from 'shared/config-builder/app-config';
import type { DeepPartial } from 'shared/config-builder/types';
import { configurePolicyMatrix } from 'shared/testing/policies';
import { describe, expect, it } from 'vitest';
import { validateLeastRoleAdministersNothing } from '#/permissions/federation-roles';
import { adminRole, memberRole } from './fixtures';

const roles = createRoleRegistry([adminRole, memberRole] as const);
type Role = typeof adminRole | typeof memberRole;
const organizationOf = (elevated: Role[]) =>
  createEntityHierarchy(roles)
    .user()
    .organization({ roles: [adminRole, memberRole], elevated })
    .build();

type Cells = Partial<Record<'create' | 'read' | 'update' | 'delete', 0 | 1>>;
// The least role's cells on the organization; the most privileged role holds every cell in every row.
const withLeastCells = (cells: Cells, hierarchy: ReturnType<typeof organizationOf>) =>
  configurePolicyMatrix(
    ['organization'] satisfies EntityType[],
    ({ channels }) => {
      channels.organization[adminRole]({ create: 1, read: 1, update: 1, delete: 1 });
      channels.organization[memberRole](cells);
    },
    { hierarchy },
  );

// An app may declare its sign-in methods as a tuple that cannot name `lti`.
const namesFederation = (strategies: readonly unknown[]) => strategies.includes('lti') || strategies.includes('sso');
const federationInSomeMode = Object.values<DeepPartial<typeof config>>(configModes).some((mode) =>
  namesFederation(mode.enabledAuthStrategies ?? config.enabledAuthStrategies),
);

describe('the least organization role a federation may give', () => {
  it.each([
    { name: 'reads and creates', elevated: [], cells: { read: 1, create: 1 }, refusal: null },
    { name: 'is elevated', elevated: [adminRole, memberRole], cells: { read: 1 }, refusal: '(elevated)' },
    { name: 'updates the organization', elevated: [], cells: { read: 1, update: 1 }, refusal: '(organization.update = 1)' },
    { name: 'deletes the organization', elevated: [], cells: { read: 1, delete: 1 }, refusal: '(organization.delete = 1)' },
  ] satisfies { name: string; elevated: Role[]; cells: Cells; refusal: string | null }[])('$name', ({ elevated, cells, refusal }) => {
    const hierarchy = organizationOf(elevated);
    const check = () => validateLeastRoleAdministersNothing(hierarchy, withLeastCells(cells, hierarchy));
    if (refusal === null) expect(check).not.toThrow();
    else expect(check).toThrow(`the least privileged organization role "${memberRole}" administers ${refusal}`);
  });

  it.runIf(federationInSomeMode)("passes the app's own config, which a mode boots with lti or sso on", () => {
    expect(() => validateLeastRoleAdministersNothing()).not.toThrow();
  });
});
