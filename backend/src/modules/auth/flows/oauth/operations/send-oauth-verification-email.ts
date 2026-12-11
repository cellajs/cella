// review status:unreviewed

import { appConfig } from 'shared';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { mailer } from '#/lib/mailer';
import type { AuthMethod } from '#/modules/auth/core/auth-methods';
import { authMethodLabels } from '#/modules/auth/core/general/helpers/auth-method-labels';
import { issueToken, type NewToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { tokenLinkUrl } from '#/modules/auth/core/tokens/token-policies';
import type { PendingSignUp } from '#/modules/auth/core/tokens/tokens-queries';
import { findIdentityById } from '#/modules/user/identities-queries';
import { findEmail, findUserById } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';
import { oauthVerificationEmail } from '../../../../../../emails';

/** The email goes out after the callback's transactions, on the base pool. */
const dbCtx = { var: { db: baseDb } };

type Props = { redirectPath?: string | null } & (
  | { userId: string; identityId: string }
  | {
      signUp: PendingSignUp;
      /** The address the provider asserted, where the email goes. */
      email: string;
    }
);

/** An identity stores the method slug as its provider. */
const readableProviderName = (provider: string) => authMethodLabels[provider as AuthMethod] ?? provider;

/** The token to issue and what the email says, for a sign-up or for an identity. */
const verificationFor = async (props: Props) => {
  // Kept on the token row (not the emailed URL) so the deep link doesn't leak into email bodies
  const redirectPath = props.redirectPath || null;

  if ('signUp' in props) {
    const { signUp, email } = props;
    const token: NewToken = { kind: 'oauth-verification', email, pendingSignUp: signUp, redirectPath };
    return { token, name: signUp.name, lng: appConfig.defaultLanguageCode, providerName: readableProviderName(signUp.provider), isNewUser: true };
  }

  const user = await findUserById(dbCtx, { id: props.userId });
  if (!user) throw new AppError(404, 'not_found', 'error', { entityType: 'user' });

  const identity = await findIdentityById(dbCtx, { id: props.identityId });
  if (!identity) throw new AppError(404, 'not_found', 'error', { meta: { resource: 'identity' } });

  // The address under verification is the provider's, which may differ from the account's own.
  const email = identity.email ?? user.email;

  if (identity.provenAt !== null && (await findEmail(dbCtx, { email }))) {
    throw new AppError(409, 'email_exists', 'warn', { entityType: 'user' });
  }

  const token: NewToken = {
    kind: 'oauth-verification',
    userId: user.id,
    email,
    createdBy: user.id,
    identityId: identity.id,
    redirectPath,
  };
  return { token, name: user.name, lng: user.languageCode, providerName: readableProviderName(identity.provider), isNewUser: false };
};

/** Emails a link proving whoever holds the provider account also holds the emailed address; a fresh email replaces earlier ones. */
export const sendOAuthVerificationEmail = async (props: Props) => {
  const { token, name, lng, providerName, isNewUser } = await verificationFor(props);

  const { token: issued, rawToken } = await issueToken(dbCtx, token);

  const verificationLink = tokenLinkUrl('oauth-verification', rawToken);

  const staticProps = { verificationLink, name, providerEmail: issued.email, providerName, isNewUser };
  const recipients = [{ email: issued.email, lng }];

  mailer.sendEmails(oauthVerificationEmail, staticProps, recipients).catch((err) => log.error('Failed to send OAuth verification email', { err }));

  if (appConfig.mode === 'development') console.info(`[verification-link] ${issued.email} ${verificationLink}`);

  log.info('Verification email sent', { userId: issued.userId, signUp: !!issued.pendingSignUp });
};
