// review status:unreviewed

import { appConfig } from 'shared';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { isFederationKey } from '#/modules/auth/core/federations/federations';
import { findConnectionWithOrganization } from '#/modules/connections/connections-queries';
import { connectionServes } from '#/modules/tenants/tenant-serving';

const dbCtx = { var: { db: baseDb } };

/**
 * A connection's public entry page: it shows only what the sign-in itself would reveal.
 * @throws AppError 404 `not_found` unless the id names an SSO connection of a known federation.
 */
export const getSsoEntryOp = async (connectionId: string) => {
  const entry = await findConnectionWithOrganization(dbCtx, { id: connectionId });
  const connection = entry?.connection;
  if (!entry || !connection || connection.kind !== 'sso' || !isFederationKey(connection.federation)) {
    throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'connection' } });
  }

  // A connection of a tenant that serves no one shows as disabled: its sign-in refuses too.
  const status = connection.status === 'active' && !(await connectionServes(connection)) ? 'disabled' : connection.status;
  return {
    id: connection.id,
    status,
    federation: { key: connection.federation, name: appConfig.federations[connection.federation].name },
    institution: { name: connection.name, logoUrl: connection.config.logoUrl ?? null },
    organization: entry.organization,
  };
};
