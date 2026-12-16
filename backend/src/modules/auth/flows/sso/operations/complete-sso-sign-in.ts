// review:unreviewed

import type { RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import type { Federation } from '#/modules/auth/core/federations/federations';
import { stepUpWindow } from '#/modules/auth/core/step-up/helpers/step-up';
import { finishSignIn } from '#/modules/auth/flows/finish-sign-in';
import { provesAddress } from '#/modules/auth/flows/sso/helpers/address-authority';
import type { SsoClaims } from '#/modules/auth/flows/sso/helpers/federation-client';
import { assertedInstitution, type SsoProfile, snapshotOf, transformSsoClaims } from '#/modules/auth/flows/sso/helpers/transform-sso-claims';
import { connectSsoIdentity, touchSsoIdentity } from '#/modules/auth/flows/sso/operations/connect-sso-identity';
import { createSsoAccount } from '#/modules/auth/flows/sso/operations/create-sso-account';
import type { RoundTrip } from '#/modules/auth/flows/sso/sso-schema';
import type { ConnectionModel } from '#/modules/connections/connections-db';
import { findActiveSsoConnectionByClaim, findConnectionById } from '#/modules/connections/connections-queries';
import { connectionServes } from '#/modules/tenants/tenant-serving';
import type { EmailProof } from '#/modules/user/emails-db';
import type { IdentityModel } from '#/modules/user/identities-db';
import { findIdentityBySubject } from '#/modules/user/identities-queries';
import { addProvenEmail } from '#/modules/user/operations/email-proof';
import { findUserById } from '#/modules/user/user-queries';
import { isoDateAgo } from '#/utils/iso-date';
import { log } from '#/utils/logger';

const dbCtx = { var: { db: baseDb } };

/** A sign-in the federation verified: its claims and the state cookie of its round trip. */
export interface SsoSignIn {
  federation: Federation;
  claims: SsoClaims;
  roundTrip: RoundTrip;
}

/** A verified SSO sign-in, resolved against its connection. */
export interface SsoSignInFacts {
  federation: Federation;
  connection: ConnectionModel;
  claims: SsoClaims;
  profile: SsoProfile;
  /** The asserted address when the institution proves it. Every sign-in stamps it: `findAddressGovernance` reads the last proof. */
  provenEmail: string | undefined;
  /** The claims kept on the identity row. */
  snapshot: Record<string, unknown>;
  /** Undefined on the subject's first sign-in. */
  identity: IdentityModel | undefined;
}

/**
 * Completes a verified SSO sign-in, first checking that its connection serves and accepts the asserted institution.
 * @throws AppError 403 `sso_wrong_institution` when no serving connection of this federation accepts the institution.
 */
export const completeSsoSignIn = async (ctx: RequestContext, { federation, claims, roundTrip }: SsoSignIn) => {
  const { kind, redirectPath, connectionId } = roundTrip;

  const claimed = assertedInstitution(federation, claims);
  const connection = connectionId
    ? await findConnectionById(dbCtx, { id: connectionId })
    : claimed
      ? await findActiveSsoConnectionByClaim(dbCtx, { federation: federation.key, claimValue: claimed })
      : undefined;

  if (
    connection?.kind !== 'sso' ||
    connection.federation !== federation.key ||
    !(await connectionServes(connection)) ||
    !claimed ||
    !connection.claimValues.includes(claimed)
  ) {
    throw new AppError(403, 'sso_wrong_institution', 'warn', { meta: { authMethod: federation.key, institution: claimed ?? null } });
  }

  const profile = transformSsoClaims(claims);
  const snapshot = snapshotOf(federation, claims);
  const identity = await findIdentityBySubject(dbCtx, { kind: 'sso', provider: federation.key, subject: claims.sub });
  const { email } = profile;
  const provenEmail = email && provesAddress(federation, connection, { institution: claimed, email }) ? email : undefined;
  const facts = { federation, connection, claims, profile, provenEmail, snapshot, identity };
  const mfaAt = assertedMfaAt(federation, claims);

  const user =
    kind === 'connect'
      ? await connectSsoIdentity(ctx, facts)
      : identity
        ? await signInSsoIdentity(identity, facts)
        : await createSsoAccount(ctx, facts);

  return finishSignIn(ctx, user, federation.key, redirectPath, {
    connectionId: connection.id,
    ...(mfaAt && { steppedUpVia: 'sso' as const, steppedUpAt: mfaAt }),
  });
};

/** When the asserted MFA happened; undefined outside the step-up window: an IdP session may be hours old. */
const assertedMfaAt = (federation: Federation, { acr, auth_time: authTime }: SsoClaims): string | undefined => {
  if (typeof acr !== 'string' || !federation.mfaAcr?.includes(acr) || typeof authTime !== 'number') return undefined;
  const authenticatedAt = new Date(Math.min(authTime * 1000, Date.now())).toISOString();
  return authenticatedAt > isoDateAgo(stepUpWindow) ? authenticatedAt : undefined;
};

const signInSsoIdentity = async (identity: IdentityModel, { federation, connection, profile, provenEmail, snapshot }: SsoSignInFacts) => {
  const user = await findUserById(dbCtx, { id: identity.userId });
  if (!user) throw new AppError(404, 'not_found', 'error', { entityType: 'user' });

  await touchSsoIdentity(identity, { profile, snapshot, connection });
  if (provenEmail) await proveAssertedAddress(user.id, provenEmail, federation.key);
  return user;
};

/** An address another account holds is logged, never a sign-in failure. */
const proveAssertedAddress = async (userId: string, email: string, via: EmailProof) => {
  try {
    await addProvenEmail(dbCtx, { userId, email, via });
  } catch (error) {
    if (error instanceof AppError && error.status === 409) {
      log.warn('Asserted address held by another account', { userId, authMethod: via });
      return;
    }
    throw error;
  }
};
