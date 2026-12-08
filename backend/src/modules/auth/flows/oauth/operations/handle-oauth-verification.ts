import { appConfig } from 'shared';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import type { TokenRecord } from '#/modules/auth/core/tokens/tokens-queries';
import { findIdentityById } from '#/modules/user/identities-queries';

const dbCtx = { var: { db: baseDb } };

const verificationProvider = async (token: TokenRecord) => {
  if (token.pendingSignUp) return token.pendingSignUp.provider;
  if (!token.userId || !token.identityId) throw new AppError(500, 'server_error', 'error');

  const identity = await findIdentityById(dbCtx, { id: token.identityId });
  if (!identity) throw new AppError(400, 'invalid_request', 'warn');
  return identity.provider;
};

/** Where a redeemed verification link goes: the provider, to sign in again with the account under verification. */
export const oauthVerificationUrl = async (token: TokenRecord) => {
  const verificationURL = new URL(`${appConfig.backendAuthUrl}/${await verificationProvider(token)}`);
  verificationURL.searchParams.set('kind', 'verify');

  // The post-auth redirect stays on the token row, where the verify initiation reads it.
  return verificationURL.toString();
};
