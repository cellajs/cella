import { appConfig } from 'shared';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { isFederationKey } from '#/modules/auth/core/federations/federations';
import { findConnectionEntry } from '#/modules/connections/connections-queries';
import { connectionServes } from '#/modules/tenants/tenant-serving';

const dbCtx = { var: { db: baseDb } };

/**
 * What the entry page of a connection shows. Public: the id is the link an institution shares, and the page says only
 * what the sign-in itself would reveal.
 * @throws AppError 404 `not_found` for an unknown connection or one that is not an SSO connection of a known federation.
 */
export const getSsoEntryOp = async (connectionId: string) => {
  const entry = await findConnectionEntry(dbCtx, { id: connectionId });
  const connection = entry?.connection;
  if (!entry || !connection || connection.kind !== 'sso' || !isFederationKey(connection.federation)) {
    throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'connection' } });
  }

  // A connection of a tenant that serves no one shows as switched off, as its sign-in answers.
  const status = connection.status === 'active' && !(await connectionServes(connection)) ? 'disabled' : connection.status;
  return {
    id: connection.id,
    status,
    federation: { key: connection.federation, name: appConfig.federations[connection.federation].name },
    institution: { name: connection.name, logoUrl: connection.config.logoUrl ?? null },
    organization: entry.organization,
  };
};
