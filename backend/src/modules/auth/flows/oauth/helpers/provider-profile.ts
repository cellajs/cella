// review status:unreviewed

import type { JsonValue, UserInfoResponse } from 'oauth4webapi';
import slugify from 'slugify';
import type { GithubUserEmailProps, GithubUserProps } from '#/modules/auth/flows/oauth/helpers/providers';
import { slugFromEmail } from '#/utils/slug';

/** A provider's profile, its address lower-cased and trimmed. */
export type ProviderProfile = {
  id: string;
  slug: string;
  email: string;
  /** True when the provider hosts the mailbox: its sign-in proves the inbox, which `emailVerified` alone does not. */
  provesAddress?: boolean;
  name: string;
  emailVerified: boolean;
  givenName: string;
  familyName: string;
};

/** The claims a Google or Microsoft sign-in verified; Microsoft may send the name claims without an underscore. */
type OidcProviderClaims = Pick<UserInfoResponse, 'sub' | 'name' | 'given_name' | 'family_name' | 'email' | 'email_verified'> & {
  /** The Google Workspace domain of the account; absent for a consumer account. */
  hd?: JsonValue;
  givenname?: JsonValue;
  familyname?: JsonValue;
};

/** Normalizes Google/Microsoft OAuth profile data into a `ProviderProfile`. Throws if no email. */
export const transformOidcClaims = (user: OidcProviderClaims): ProviderProfile => {
  if (!user.email) throw new Error('no_email_found');

  const normalizedEmail = user.email.toLowerCase().trim();

  const givenName = user.given_name ?? (typeof user.givenname === 'string' ? user.givenname : '');
  const familyName = user.family_name ?? (typeof user.familyname === 'string' ? user.familyname : '');
  const name = user.name || `${givenName} ${familyName}`.trim();
  const emailVerified = user.email_verified === true;

  return {
    id: user.sub,
    slug: slugFromEmail(normalizedEmail),
    email: normalizedEmail,
    // Google hosts Gmail and Workspace (`hd`) mailboxes; for other addresses its flag dates from account creation.
    provesAddress: emailVerified && (normalizedEmail.endsWith('@gmail.com') || !!user.hd),
    name,
    emailVerified,
    givenName,
    familyName,
  };
};

/** Normalizes GitHub profile data (and its email list) into a `ProviderProfile`. Throws if no primary email. */
export const transformGithubProfile = (user: GithubUserProps, emails: GithubUserEmailProps[]): ProviderProfile => {
  const primaryEmail = emails.find((email) => email.primary);
  if (!primaryEmail) throw new Error('no_email_found');

  const normalizedEmail = primaryEmail.email.toLowerCase().trim();
  const slug = slugify(user.login, { lower: true, strict: true });
  const { givenName, familyName } = splitFullName(user.name || slug);

  return {
    id: String(user.id),
    slug,
    email: normalizedEmail,
    name: user.name || user.login,
    emailVerified: primaryEmail.verified,
    givenName,
    familyName,
  };
};

const splitFullName = (name: string) => {
  const [givenName = '', ...rest] = name.trim().split(/\s+/);
  return { givenName, familyName: rest.join(' ') };
};
