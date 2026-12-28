// review:unreviewed

import { appConfig, isFederationKey } from 'shared';
import { AppError } from '#/core/app-error';
import { baseDb } from '#/db/db';
import { findConnectionWithOrganization } from '#/modules/connections/connections-queries';
import { connectionServes } from '#/modules/tenants/tenant-serving';

const dbCtx = { var: { db: baseDb } };

/**
 * A connection's public entry page: it shows only what the sign-in itself would reveal.
 * @throws AppError 404 `not_found` unless the id identifies an SSO connection of a known federation.
 */
export const getSsoEntryOp = async (connectionId: string) => {
  const entry = await findConnectionWithOrganization(dbCtx, { id: connectionId });
  const federation = entry?.connection.federation ?? null;
  if (entry?.connection.kind !== 'sso' || !isFederationKey(federation)) {
    throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'connection' } });
  }
  const { connection, organization } = entry;

  // A connection of a tenant that serves no one shows as disabled: its sign-in rejects too.
  const status = connection.status === 'active' && !(await connectionServes(connection)) ? 'disabled' : connection.status;
  return {
    id: connection.id,
    status,
    federation: { key: federation, name: appConfig.federations[federation].name },
    institution: { name: connection.name },
    organization,
  };
};
