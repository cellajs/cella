// review status:unreviewed

import { appConfig, type FederationKey, isAuthMethodEnabled } from 'shared';
import { baseDb } from '#/db/db';
import { isFederationConfigured, isFederationKey } from '#/modules/auth/core/federations/federations';
import { findActiveSsoFederations } from '#/modules/connections/connections-queries';

const dbCtx = { var: { db: baseDb } };

/** Federations the generic entrance offers: configured in this deployment, with an institution connected. */
export const listSignInFederations = async () => {
  if (!isAuthMethodEnabled('sso')) return [];
  return (await findActiveSsoFederations(dbCtx))
    .filter((key): key is FederationKey => isFederationKey(key) && isFederationConfigured(key))
    .map((key) => ({ key, name: appConfig.federations[key].name }));
};
