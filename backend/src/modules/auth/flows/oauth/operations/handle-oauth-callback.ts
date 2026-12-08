import type { Context } from 'hono';
import { appConfig, type EnabledOAuthProvider } from 'shared';
import { buildNotificationPath } from 'shared/notification-link';
import { safeRedirectPath } from 'shared/utils/safe-redirect-path';
import type { DbContext, Env } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { maxLength } from '#/db/utils/constraints';
import { deleteAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { sendAccountSecurityEmail } from '#/modules/auth/core/general/helpers/send-account-security-email';
import { strategyLabels } from '#/modules/auth/core/general/helpers/strategy-labels';
import {
  acceptFollowedInvitation,
  findFollowedInvitation,
  type JoinedChannel,
} from '#/modules/auth/core/invitations/operations/accept-followed-invitation';
import { maySignUp } from '#/modules/auth/core/invitations/operations/may-sign-up';
import { readBoundToken, spendCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';
import type { PendingSignUp, TokenRecord } from '#/modules/auth/core/tokens/tokens-queries';
import { finishSignIn } from '#/modules/auth/flows/finish-sign-in';
import type { TransformedUser } from '#/modules/auth/flows/oauth/helpers/transform-user-data';
import type { OAuthCookiePayload } from '#/modules/auth/flows/oauth/oauth-schema';
import { sendOAuthVerificationEmail } from '#/modules/auth/flows/oauth/operations/send-oauth-verification-email';
import { spendConnectPin } from '#/modules/auth/flows/oauth/operations/spend-connect-pin';
import type { UserWithActivity } from '#/modules/user/helpers/select';
import type { IdentityModel } from '#/modules/user/identities-db';
import { findIdentityBySubject, insertIdentity, updateIdentity } from '#/modules/user/identities-queries';
import { createAccount } from '#/modules/user/operations/create-account';
import { addProvenEmail, requireEmailVerified } from '#/modules/user/operations/email-proof';
import { findUserByEmail, findUserById } from '#/modules/user/user-queries';
import { getIsoDate } from '#/utils/iso-date';

const dbCtx = { var: { db: baseDb } };

type OAuthFlowResult =
  | { type: 'verified'; user: UserWithActivity; identity: IdentityModel; joined?: JoinedChannel | null }
  | {
      /** A provider account a proven user connected, awaiting the click on its verification mail. */
      type: 'unverified';
      identity: IdentityModel;
    }
  | {
      /** A sign-up without an account: it waits on the verification mail sent to the provider's address. */
      type: 'pending';
      signUp: PendingSignUp;
      email: string;
    };

interface BaseCallbackProps {
  providerUser: TransformedUser;
  provider: EnabledOAuthProvider;
  identity?: IdentityModel | null;
}

/** Runs the callback's auth, connect, invite or verify flow, then signs in or sends a verification mail. */
export const handleOAuthCallback = async (
  ctx: Context<Env>,
  oauthPayload: OAuthCookiePayload,
  providerUser: TransformedUser,
  provider: EnabledOAuthProvider,
): Promise<Response> => {
  const { kind, redirectPath } = oauthPayload;

  // The provider's subject is the identity; the asserted address is a snapshot that may have changed since linking.
  const identity = await findIdentityBySubject(dbCtx, { provider, subject: providerUser.id });

  const flows: Record<OAuthCookiePayload['kind'], (props: { ctx: Context<Env> } & BaseCallbackProps) => Promise<OAuthFlowResult>> = {
    auth: authCallbackFlow,
    connect: connectCallbackFlow,
    invite: inviteCallbackFlow,
    verify: verifyCallbackFlow,
  };
  const result = await flows[kind]({ ctx, providerUser, provider, identity });

  return processCallbackResult({ ctx, redirectPath, provider, ...result });
};

/** Sign-in or sign-up: yields a verified identity, an unverified identity or a pending sign-up. */
const authCallbackFlow = async ({ providerUser, provider, identity = null }: BaseCallbackProps): Promise<OAuthFlowResult> => {
  if (identity && identity.verifiedAt !== null) {
    const user = await findUserById(dbCtx, { id: identity.userId });
    await touchIdentity(identity, providerUser);
    return { type: 'verified', user, identity };
  }

  // An unverified identity is a connect awaiting its mail: the mail goes again, to the account's own address.
  if (identity) {
    const user = await findUserById(dbCtx, { id: identity.userId });
    // Signed out, the mail never goes to another inbox: its click would sign that inbox's holder in to this account.
    if (providerUser.email !== user.email) throw new AppError(409, 'oauth_conflict', 'warn');
    await refreshIdentityEmail(identity, providerUser);
    return { type: 'unverified', identity };
  }

  // An unverified address gets one answer whether or not an account holds it; sign-up completion refuses a held one.
  if (!providerUser.emailVerified) {
    if (!appConfig.has.selfRegistration) throw new AppError(403, 'sign_up_restricted', 'info');
    return pendingSignUp(providerUser, provider);
  }

  // An account holds the address: its holder signs in to it, then connects the provider.
  const holder = await findUserByEmail(dbCtx, { email: providerUser.email });
  if (holder) throw new AppError(409, 'oauth_email_exists', 'warn');

  // Open registration or an invitation to the address; the sign-up's completion checks it again.
  const signUpAllowed = await maySignUp(dbCtx, { email: providerUser.email });
  if (!signUpAllowed) throw new AppError(403, 'sign_up_restricted', 'info');

  return pendingSignUp(providerUser, provider);
};

/** No account until the provider's address is proven: the sign-up waits on its verification mail. */
const pendingSignUp = (providerUser: TransformedUser, provider: EnabledOAuthProvider): OAuthFlowResult => {
  const { name, slug, givenName, familyName } = providerUser;
  const signUp = { provider, subject: providerUser.id, name, slug, givenName, familyName: familyName || undefined };
  return { type: 'pending', signUp, email: providerUser.email };
};

/** Connects a provider to the `oauth-connect` pin's account: the callback carries no SameSite=Strict session cookie. */
const connectCallbackFlow = async ({
  ctx,
  providerUser,
  provider,
  identity = null,
}: { ctx: Context<Env> } & BaseCallbackProps): Promise<OAuthFlowResult> => {
  const user = await spendConnectPin(ctx);

  if (identity) {
    if (identity.userId !== user.id) throw new AppError(409, 'oauth_conflict', 'warn');

    if (identity.verifiedAt !== null) {
      await touchIdentity(identity, providerUser);
      return { type: 'verified', user, identity };
    }

    await refreshIdentityEmail(identity, providerUser);
    return { type: 'unverified', identity };
  }

  // An unverified address gets one answer whether or not an account holds it; verifying refuses a held one.
  if (providerUser.emailVerified) {
    const holder = await findUserByEmail(dbCtx, { email: providerUser.email });
    if (holder && holder.id !== user.id) throw new AppError(409, 'oauth_conflict', 'warn');
  }

  const newIdentity = await insertIdentity(dbCtx, {
    values: { userId: user.id, provider, subject: providerUser.id, email: providerUser.email },
  });
  sendAccountSecurityEmail(user, 'provider-connected', { provider: strategyLabels[provider] });
  return { type: 'unverified', identity: newIdentity };
};

/** An invitation link can be forwarded: only a provider that hosts the address (`provesAddress`) skips the mail. */
const inviteCallbackFlow = async ({
  ctx,
  providerUser,
  provider,
  identity = null,
}: { ctx: Context<Env> } & BaseCallbackProps): Promise<OAuthFlowResult> => {
  const invitationToken = await readBoundToken(ctx, 'invitation');
  // The error page resumes the invitation by its token id, so another sign-in method can be taken.
  const meta = { tokenId: invitationToken.id };

  if (invitationToken.email !== providerUser.email) throw new AppError(409, 'oauth_wrong_email', 'warn', { meta });

  if (identity) throw new AppError(409, 'oauth_conflict', 'warn', { meta });

  // Every sign-up writes its email row: this lookup finds a held address, verified or not.
  const holder = await findUserByEmail(dbCtx, { email: providerUser.email });
  if (holder) throw new AppError(409, 'oauth_email_exists', 'warn', { meta });

  if (!providerUser.provesAddress) return pendingSignUp(providerUser, provider);

  const { email } = invitationToken;
  const created = await baseDb.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const user = await createAccount(txCtx, { newUser: providerUser, via: provider });
    const values = { userId: user.id, provider, subject: providerUser.id, email };
    const identity = await insertIdentity(txCtx, { values, verified: true });
    return { userId: user.id, identity };
  });

  const user = await findUserById(dbCtx, { id: created.userId });
  const { invitationId } = invitationToken;
  const followed = invitationId ? { invitationId, email } : null;
  const joined = await acceptFollowedInvitation(user, { provenEmail: providerUser.email, followed });
  return { type: 'verified', user, identity: created.identity, joined };
};

/** Completes this browser's verification link after the same provider account signs in again; a link signs in once. */
const verifyCallbackFlow = async ({
  ctx,
  providerUser,
  provider,
  identity = null,
}: { ctx: Context<Env> } & BaseCallbackProps): Promise<OAuthFlowResult> => {
  const verifyToken = await readBoundToken(ctx, 'oauth-verification');

  const { pendingSignUp } = verifyToken;
  if (pendingSignUp) return completeSignUp({ ctx, verifyToken, signUp: pendingSignUp, providerUser, provider, identity });

  if (!identity) throw new AppError(400, 'oauth_failed', 'error');

  if (verifyToken.email !== providerUser.email || verifyToken.identityId !== identity.id || identity.provider !== provider) {
    throw new AppError(400, 'oauth_failed', 'error');
  }

  const user = await findUserById(dbCtx, { id: identity.userId });

  const now = getIsoDate();
  await baseDb.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    await spendVerification(ctx, txCtx, verifyToken);
    if (identity.verifiedAt !== null) return;

    await updateIdentity(txCtx, { id: identity.id, userId: user.id, values: { verifiedAt: now, lastSignInAt: now } });

    // The click proved the inbox: a magic link to the address now signs in to the account.
    if (verifyToken.email === user.email) {
      await requireEmailVerified(txCtx, { userId: user.id, email: verifyToken.email, via: provider });
    } else {
      await addProvenEmail(txCtx, { userId: user.id, email: verifyToken.email, via: provider });
    }
  });
  deleteAuthCookie(ctx, 'oauth-verification');

  return { type: 'verified', user, identity };
};

/**
 * Creates the pending sign-up's account: the click on its verification mail proved the inbox.
 * @throws AppError 403 `sign_up_restricted` when the address may no longer sign up; the verification stays unspent.
 */
const completeSignUp = async ({
  ctx,
  verifyToken,
  signUp,
  providerUser,
  provider,
  identity,
}: {
  ctx: Context<Env>;
  verifyToken: TokenRecord;
  signUp: PendingSignUp;
  providerUser: TransformedUser;
  provider: EnabledOAuthProvider;
  identity: IdentityModel | null;
}): Promise<OAuthFlowResult> => {
  const { email } = verifyToken;
  if (signUp.provider !== provider || signUp.subject !== providerUser.id || email !== providerUser.email) {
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
    const values = { userId: user.id, provider, subject: signUp.subject, email };
    const identity = await insertIdentity(txCtx, { values, verified: true });
    return { userId: user.id, identity };
  });
  // The spend is committed: the cookie that named the verification goes with it.
  deleteAuthCookie(ctx, 'oauth-verification');

  const user = await findUserById(dbCtx, { id: created.userId });
  const joined = await acceptFollowedInvitation(user, { provenEmail: email, followed });
  return { type: 'verified', user, identity: created.identity, joined };
};

/**
 * Of two concurrent completions, only the one whose transaction spends the verification writes anything.
 * The caller deletes the cookie after its transaction commits.
 * @throws AppError 401 `oauth-verification_expired` when it was spent or expired meanwhile.
 */
const spendVerification = async (ctx: Context<Env>, txCtx: DbContext, verifyToken: TokenRecord) => {
  const spent = await spendCookieToken(ctx, 'oauth-verification', { deleteCookie: 'after-commit', txCtx });
  if (spent?.id !== verifyToken.id) throw new AppError(401, 'oauth-verification_expired', 'warn');
};

/** The verify click compares the identity's address with the provider's: a stale address could never verify. */
const refreshIdentityEmail = async (identity: IdentityModel, providerUser: TransformedUser) => {
  if (identity.email === providerUser.email) return;
  await updateIdentity(dbCtx, { id: identity.id, values: { email: providerUser.email } });
};

const touchIdentity = async (identity: IdentityModel, providerUser: TransformedUser) => {
  await updateIdentity(dbCtx, { id: identity.id, values: { lastSignInAt: getIsoDate(), email: providerUser.email } });
};

const processCallbackResult = async (info: OAuthFlowResult & { ctx: Context<Env>; provider: EnabledOAuthProvider; redirectPath?: string }) => {
  const { ctx, provider, redirectPath } = info;

  if (info.type === 'verified') return finishSignIn(ctx, info.user, provider, redirectPath ?? (info.joined && buildNotificationPath(info.joined)));

  // Stored on the verification token; null means "use the default path" at the final hop.
  const tokenRedirectPath = safeRedirectPath(redirectPath, maxLength.field);

  // Awaited so the verification token is persisted before the redirect to the "check your email" page.
  if (info.type === 'pending') {
    await sendOAuthVerificationEmail({ signUp: info.signUp, email: info.email, redirectPath: tokenRedirectPath });
  } else {
    await sendOAuthVerificationEmail({ userId: info.identity.userId, identityId: info.identity.id, redirectPath: tokenRedirectPath });
  }

  const reason = info.type === 'pending' ? 'signup' : 'connect';
  const verificationPage = new URL(`/auth/email-verification/${reason}?provider=${provider}`, appConfig.frontendUrl);
  return ctx.redirect(verificationPage, 302);
};
