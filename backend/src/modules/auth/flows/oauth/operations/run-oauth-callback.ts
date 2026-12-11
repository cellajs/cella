// review status:unreviewed

import { appConfig, type EnabledOAuthProvider } from 'shared';
import { buildNotificationPath } from 'shared/notification-link';
import { safeRedirectPath } from 'shared/utils/safe-redirect-path';
import type { DbContext, RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { maxLength } from '#/db/utils/constraints';
import { authMethodLabels } from '#/modules/auth/core/general/helpers/auth-method-labels';
import { deleteAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { sendAccountSecurityEmail } from '#/modules/auth/core/general/helpers/send-account-security-email';
import {
  acceptFollowedInvitation,
  findFollowedInvitation,
  type JoinedChannel,
} from '#/modules/auth/core/invitations/operations/accept-followed-invitation';
import { maySignUp } from '#/modules/auth/core/invitations/operations/may-sign-up';
import { readCookieToken, spendCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';
import type { PendingSignUp, TokenModel } from '#/modules/auth/core/tokens/tokens-queries';
import { finishSignIn } from '#/modules/auth/flows/finish-sign-in';
import type { ProviderProfile } from '#/modules/auth/flows/oauth/helpers/provider-profile';
import type { RoundTrip } from '#/modules/auth/flows/oauth/oauth-schema';
import { sendOAuthVerificationEmail } from '#/modules/auth/flows/oauth/operations/send-oauth-verification-email';
import { spendConnectToken } from '#/modules/auth/flows/oauth/operations/spend-connect-token';
import type { UserWithActorTimes } from '#/modules/user/helpers/select';
import type { IdentityModel } from '#/modules/user/identities-db';
import { findIdentityBySubject, insertIdentity, updateIdentity } from '#/modules/user/identities-queries';
import { createAccount } from '#/modules/user/operations/create-account';
import { addProvenEmail, requireEmailProven } from '#/modules/user/operations/email-proof';
import { findUserByEmail, findUserById } from '#/modules/user/user-queries';
import { getIsoDate } from '#/utils/iso-date';

const dbCtx = { var: { db: baseDb } };

/** @throws AppError 404 `not_found` for a user deleted since their identity or account was read. */
const readUser = async (id: string) => {
  const user = await findUserById(dbCtx, { id });
  if (!user) throw new AppError(404, 'not_found', 'error', { entityType: 'user' });
  return user;
};

type OAuthFlowResult =
  | { type: 'verified'; user: UserWithActorTimes; identity: IdentityModel; joined?: JoinedChannel | null }
  | {
      /** A provider account a proven user connected, awaiting the click on its verification email. */
      type: 'unverified';
      identity: IdentityModel;
    }
  | {
      /** A sign-up without an account: it waits on the verification email sent to the provider's address. */
      type: 'pending';
      signUp: PendingSignUp;
      email: string;
    };

interface BaseCallbackProps {
  profile: ProviderProfile;
  provider: EnabledOAuthProvider;
  identity?: IdentityModel | null;
}

/** Runs the callback's auth, connect, invite or verify flow, then signs in or sends a verification email. */
export const runOAuthCallback = async (
  ctx: RequestContext,
  roundTrip: RoundTrip,
  profile: ProviderProfile,
  provider: EnabledOAuthProvider,
): Promise<Response> => {
  const { kind, redirectPath } = roundTrip;

  // The provider's subject is the identity; the asserted address is a snapshot that may have changed since connecting.
  const identity = await findIdentityBySubject(dbCtx, { provider, subject: profile.id });

  const flows: Record<RoundTrip['kind'], (props: { ctx: RequestContext } & BaseCallbackProps) => Promise<OAuthFlowResult>> = {
    auth: authCallbackFlow,
    connect: connectCallbackFlow,
    invite: inviteCallbackFlow,
    verify: verifyCallbackFlow,
  };
  const result = await flows[kind]({ ctx, profile, provider, identity });

  return answerFlowResult({ ctx, redirectPath, provider, ...result });
};

/** Sign-in or sign-up: yields a verified identity, an unverified identity or a pending sign-up. */
const authCallbackFlow = async ({ profile, provider, identity = null }: BaseCallbackProps): Promise<OAuthFlowResult> => {
  if (identity && identity.provenAt !== null) {
    const user = await readUser(identity.userId);
    await touchIdentity(identity, profile);
    return { type: 'verified', user, identity };
  }

  // An unverified identity is a connect awaiting its email: the email goes again, to the account's own address.
  if (identity) {
    const user = await readUser(identity.userId);
    // Signed out, the email never goes to another inbox: its click would sign that inbox's holder in to this account.
    if (profile.email !== user.email) throw new AppError(409, 'oauth_conflict', 'warn');
    await refreshIdentityEmail(identity, profile);
    return { type: 'unverified', identity };
  }

  // An unverified address gets one answer whether or not an account holds it; sign-up completion refuses a held one.
  if (!profile.emailVerified) {
    if (!appConfig.has.selfRegistration) throw new AppError(403, 'sign_up_restricted', 'info');
    return pendingSignUp(profile, provider);
  }

  // An account holds the address: its holder signs in to it, then connects the provider.
  const holder = await findUserByEmail(dbCtx, { email: profile.email });
  if (holder) throw new AppError(409, 'oauth_email_exists', 'warn');

  // Open registration or an invitation to the address; the sign-up's completion checks it again.
  const signUpAllowed = await maySignUp(dbCtx, { email: profile.email });
  if (!signUpAllowed) throw new AppError(403, 'sign_up_restricted', 'info');

  return pendingSignUp(profile, provider);
};

/** No account until the provider's address is proven: the sign-up waits on its verification email. */
const pendingSignUp = (profile: ProviderProfile, provider: EnabledOAuthProvider): OAuthFlowResult => {
  const { name, slug, givenName, familyName } = profile;
  const signUp = { provider, subject: profile.id, name, slug, givenName, familyName: familyName || undefined };
  return { type: 'pending', signUp, email: profile.email };
};

/** Connects a provider to the `oauth-connect` token's account: the callback carries no SameSite=Strict session cookie. */
const connectCallbackFlow = async ({
  ctx,
  profile,
  provider,
  identity = null,
}: { ctx: RequestContext } & BaseCallbackProps): Promise<OAuthFlowResult> => {
  const user = await spendConnectToken(ctx);

  if (identity) {
    if (identity.userId !== user.id) throw new AppError(409, 'oauth_conflict', 'warn');

    if (identity.provenAt !== null) {
      await touchIdentity(identity, profile);
      return { type: 'verified', user, identity };
    }

    await refreshIdentityEmail(identity, profile);
    return { type: 'unverified', identity };
  }

  // An unverified address gets one answer whether or not an account holds it; verifying refuses a held one.
  if (profile.emailVerified) {
    const holder = await findUserByEmail(dbCtx, { email: profile.email });
    if (holder && holder.id !== user.id) throw new AppError(409, 'oauth_conflict', 'warn');
  }

  const newIdentity = await insertIdentity(dbCtx, {
    values: { userId: user.id, provider, subject: profile.id, email: profile.email },
  });
  sendAccountSecurityEmail(user, 'provider-connected', { provider: authMethodLabels[provider] });
  return { type: 'unverified', identity: newIdentity };
};

/** An invitation link can be forwarded: only a provider that hosts the address (`provesAddress`) skips the email. */
const inviteCallbackFlow = async ({
  ctx,
  profile,
  provider,
  identity = null,
}: { ctx: RequestContext } & BaseCallbackProps): Promise<OAuthFlowResult> => {
  const invitationToken = await readCookieToken(ctx, 'invitation');
  // The error page resumes the invitation by its token id, so another sign-in method can be taken.
  const meta = { tokenId: invitationToken.id };

  if (invitationToken.email !== profile.email) throw new AppError(409, 'oauth_wrong_email', 'warn', { meta });

  if (identity) throw new AppError(409, 'oauth_conflict', 'warn', { meta });

  // Every sign-up writes its email row: this lookup finds a held address, verified or not.
  const holder = await findUserByEmail(dbCtx, { email: profile.email });
  if (holder) throw new AppError(409, 'oauth_email_exists', 'warn', { meta });

  if (!profile.provesAddress) return pendingSignUp(profile, provider);

  const { email } = invitationToken;
  const created = await baseDb.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const user = await createAccount(txCtx, { newUser: profile, via: provider });
    const at = getIsoDate();
    const values = { userId: user.id, provider, subject: profile.id, email, provenAt: at, lastSignInAt: at };
    const identity = await insertIdentity(txCtx, { values });
    return { userId: user.id, identity };
  });

  const user = await readUser(created.userId);
  const { invitationId } = invitationToken;
  const followed = invitationId ? { invitationId, email } : null;
  const joined = await acceptFollowedInvitation(user, { provenEmail: profile.email, followed });
  return { type: 'verified', user, identity: created.identity, joined };
};

/** Completes this browser's verification link after the same provider account signs in again; a link signs in once. */
const verifyCallbackFlow = async ({
  ctx,
  profile,
  provider,
  identity = null,
}: { ctx: RequestContext } & BaseCallbackProps): Promise<OAuthFlowResult> => {
  const verifyToken = await readCookieToken(ctx, 'oauth-verification');

  const { pendingSignUp } = verifyToken;
  if (pendingSignUp) return completeSignUp({ ctx, verifyToken, signUp: pendingSignUp, profile, provider, identity });

  if (!identity) throw new AppError(400, 'oauth_failed', 'error');

  if (verifyToken.email !== profile.email || verifyToken.identityId !== identity.id || identity.provider !== provider) {
    throw new AppError(400, 'oauth_failed', 'error');
  }

  const user = await readUser(identity.userId);

  const now = getIsoDate();
  await baseDb.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    await spendVerification(ctx, txCtx, verifyToken);
    if (identity.provenAt !== null) return;

    await updateIdentity(txCtx, { id: identity.id, userId: user.id, values: { provenAt: now, lastSignInAt: now } });

    // The click proved the inbox: a magic link to the address now signs in to the account.
    if (verifyToken.email === user.email) {
      await requireEmailProven(txCtx, { userId: user.id, email: verifyToken.email, via: provider });
    } else {
      await addProvenEmail(txCtx, { userId: user.id, email: verifyToken.email, via: provider });
    }
  });
  deleteAuthCookie(ctx, 'oauth-verification');

  return { type: 'verified', user, identity };
};

/**
 * Creates the pending sign-up's account: the click on its verification email proved the inbox.
 * @throws AppError 403 `sign_up_restricted` when the address may no longer sign up; the verification stays unspent.
 */
const completeSignUp = async ({
  ctx,
  verifyToken,
  signUp,
  profile,
  provider,
  identity,
}: {
  ctx: RequestContext;
  verifyToken: TokenModel;
  signUp: PendingSignUp;
  profile: ProviderProfile;
  provider: EnabledOAuthProvider;
  identity: IdentityModel | null;
}): Promise<OAuthFlowResult> => {
  const { email } = verifyToken;
  if (signUp.provider !== provider || signUp.subject !== profile.id || email !== profile.email) {
    throw new AppError(400, 'oauth_failed', 'error');
  }

  if (identity) throw new AppError(409, 'oauth_conflict', 'warn');
  if (await findUserByEmail(dbCtx, { email })) throw new AppError(409, 'oauth_email_exists', 'warn');

  // Read before the account claims the invitations of its address, which deletes their links.
  const followed = await findFollowedInvitation(ctx);
  const created = await baseDb.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    // Checked before the spend: a refusal leaves the verification and this browser's cookie as they were.
    if (!(await maySignUp(txCtx, { email }))) throw new AppError(403, 'sign_up_restricted', 'info');

    await spendVerification(ctx, txCtx, verifyToken);

    const { name, slug, givenName, familyName } = signUp;
    const user = await createAccount(txCtx, { newUser: { email, name, slug, givenName, familyName }, via: provider });
    const at = getIsoDate();
    const values = { userId: user.id, provider, subject: signUp.subject, email, provenAt: at, lastSignInAt: at };
    const identity = await insertIdentity(txCtx, { values });
    return { userId: user.id, identity };
  });
  // The spend is committed: the cookie that named the verification goes with it.
  deleteAuthCookie(ctx, 'oauth-verification');

  const user = await readUser(created.userId);
  const joined = await acceptFollowedInvitation(user, { provenEmail: email, followed });
  return { type: 'verified', user, identity: created.identity, joined };
};

/**
 * Of two concurrent completions, only the one whose transaction spends the verification writes anything.
 * The flow deletes the cookie after its transaction commits.
 * @throws AppError 401 `oauth-verification_expired` when it was spent or expired meanwhile.
 */
const spendVerification = async (ctx: RequestContext, txCtx: DbContext, verifyToken: TokenModel) => {
  const spent = await spendCookieToken(ctx, 'oauth-verification', { deleteCookie: 'by-caller', txCtx });
  if (spent?.id !== verifyToken.id) throw new AppError(401, 'oauth-verification_expired', 'warn');
};

/** The verify click compares the identity's address with the provider's: a stale address could never verify. */
const refreshIdentityEmail = async (identity: IdentityModel, profile: ProviderProfile) => {
  if (identity.email === profile.email) return;
  await updateIdentity(dbCtx, { id: identity.id, values: { email: profile.email } });
};

const touchIdentity = async (identity: IdentityModel, profile: ProviderProfile) => {
  await updateIdentity(dbCtx, { id: identity.id, values: { lastSignInAt: getIsoDate(), email: profile.email } });
};

const answerFlowResult = async (result: OAuthFlowResult & { ctx: RequestContext; provider: EnabledOAuthProvider; redirectPath?: string }) => {
  const { ctx, provider, redirectPath } = result;

  if (result.type === 'verified')
    return finishSignIn(ctx, result.user, provider, redirectPath ?? (result.joined && buildNotificationPath(result.joined)));

  // Stored on the verification token; null means "use the default path" at the final hop.
  const tokenRedirectPath = safeRedirectPath(redirectPath, maxLength.field);

  // Awaited so the verification token is persisted before the redirect to the "check your email" page.
  if (result.type === 'pending') {
    await sendOAuthVerificationEmail({ signUp: result.signUp, email: result.email, redirectPath: tokenRedirectPath });
  } else {
    await sendOAuthVerificationEmail({ userId: result.identity.userId, identityId: result.identity.id, redirectPath: tokenRedirectPath });
  }

  const reason = result.type === 'pending' ? 'signup' : 'connect';
  const verificationPage = new URL(`/auth/email-verification/${reason}?provider=${provider}`, appConfig.frontendUrl);
  return ctx.redirect(verificationPage, 302);
};
