import { randomInt } from 'node:crypto';
import { crc32 } from 'node:zlib';
import type { Context } from 'hono';
import { appConfig } from 'shared';
import type { Env } from '#/core/context';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import type { ApiKeyModel, InsertApiKeyModel } from '#/modules/service-accounts/api-keys-db';
import { mayManageServiceAccount } from '#/modules/service-accounts/helpers/organization-role';
import type { ServiceAccountModel } from '#/modules/service-accounts/service-accounts-db';
import { accessFrom, membershipActorVars } from '#/permissions/access';
import { hashToken } from '#/utils/hash-token';
import { isExpiredDate } from '#/utils/is-expired-date';

/** `secret` keys authenticate a service account; `publishable` keys (later) identify a tenant and authorize nothing. */
const apiKeyTypes = ['secret', 'publishable'] as const;
export type ApiKeyType = (typeof apiKeyTypes)[number];

const base62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const secretLength = 32;
const checksumLength = 6;

/** The wire tag of each key type: `<app>_sk_…` is a secret key, `<app>_pk_…` a publishable one. */
const wireTags = { secret: 'sk', publishable: 'pk' } as const satisfies Record<ApiKeyType, string>;
type WireTag = (typeof wireTags)[ApiKeyType];
const typeOfTag = Object.fromEntries(Object.entries(wireTags).map(([type, tag]) => [tag, type])) as Record<WireTag, ApiKeyType>;

/** `live` keys exist only in production; everything else mints `test` keys. */
type KeyEnv = 'live' | 'test';

/** What a well-formed key of this app says about itself, in the columns the apiKeys row stores. */
export type ParsedApiKey = Pick<InsertApiKeyModel, 'prefix' | 'last4' | 'hash'> & { type: ApiKeyType; env: KeyEnv };

const toBase62 = (n: number, length: number): string => {
  let out = '';
  let value = n >>> 0;
  for (let i = 0; i < length; i++) {
    out = base62[value % 62] + out;
    value = Math.floor(value / 62);
  }
  return out;
};

/** Uniform over the alphabet: `randomInt` rejects the biased tail a `byte % 62` would keep. */
const randomBase62 = (length: number): string => {
  let out = '';
  for (let i = 0; i < length; i++) out += base62[randomInt(62)];
  return out;
};

/** The CRC-32 of a key's body in six base62 characters, the key's last six. */
export const checksumOf = (body: string): string => toBase62(crc32(body), checksumLength);

const keyPattern = new RegExp(`^${appConfig.slug}_(sk|pk)_(live|test)_([0-9A-Za-z]{${secretLength}})([0-9A-Za-z]{${checksumLength}})$`);

/**
 * `<app>_sk_live_<32 base62><6 base62 crc32>`: scannable by prefix, checkable offline, dispatched on shape by the
 * guard. Returns the plaintext (shown once) and what is stored about it.
 */
export function generateApiKey(type: ApiKeyType): { key: string; parsed: ParsedApiKey } {
  const env: KeyEnv = appConfig.mode === 'production' ? 'live' : 'test';
  const body = `${appConfig.slug}_${wireTags[type]}_${env}_${randomBase62(secretLength)}`;
  const key = `${body}${checksumOf(body)}`;
  const parsed = parseApiKey(key);
  if (!parsed) throw new Error('Generated key failed its own parse');
  return { key, parsed };
}

/** Null for anything that is not a well-formed key of this app; the checksum rejects typos before a database lookup. */
export function parseApiKey(key: string): ParsedApiKey | null {
  const match = keyPattern.exec(key);
  if (!match) return null;
  // A RegExp match types every group as a string; `keyPattern` admits only the wire tags and envs above.
  const [, tag, env, secret, checksum] = match as unknown as [string, WireTag, KeyEnv, string, string];
  const body = `${appConfig.slug}_${tag}_${env}_${secret}`;
  if (checksumOf(body) !== checksum) return null;
  return {
    type: typeOfTag[tag],
    env,
    prefix: `${appConfig.slug}_${tag}_${env}_${secret.slice(0, 4)}`,
    last4: secret.slice(-4),
    hash: hashToken(key),
  };
}

/** The raw key from `Authorization: Bearer` or `x-api-key`, when the request carries one of this app's keys. */
export function apiKeyFrom(ctx: Context<Env>): string | null {
  const bearer = ctx.req.header('authorization');
  const fromBearer = bearer?.toLowerCase().startsWith('bearer ') ? bearer.slice(7).trim() : null;
  const value = fromBearer ?? ctx.req.header('x-api-key')?.trim() ?? null;
  return value?.startsWith(`${appConfig.slug}_`) ? value : null;
}

/** Cheap header check for dispatch (CSRF skip, `actorGuard`): no parsing, no lookup. */
export const hasApiKeyHeader = (ctx: Context<Env>): boolean => apiKeyFrom(ctx) !== null;

/** Why a key does not authenticate its service account. */
export type ApiKeyRefusal = 'invalid_api_key' | 'service_account_disabled';

/**
 * A key with its service account, the organizations the account is bound in, and the memberships its issuer
 * (`createdBy`) holds there.
 */
export interface KeyWithIssuer {
  apiKey: Pick<ApiKeyModel, 'revokedAt' | 'expiresAt' | 'createdBy'>;
  account: Pick<ServiceAccountModel, 'status' | 'bindings'>;
  organizations: OrganizationModel[];
  issuerMemberships: MembershipBaseModel[];
}

/**
 * The one rule for a secret key and every access token minted with it: the key authenticates while it is neither
 * revoked nor past its expiry, its service account is active, and its issuer could still issue it
 * (`mayManageServiceAccount` in each binding's organization, judged by the issuer's memberships alone). The clock is
 * read at the call: a cached key or verdict asks again at every use, and an expiry passes unannounced.
 * @returns Why the key does not authenticate, or null while it does. An issuer who lost standing answers as a revoked
 * key does: the holder learns nothing of the issuer.
 */
export function apiKeyRefusal({ apiKey, account, organizations, issuerMemberships }: KeyWithIssuer): ApiKeyRefusal | null {
  if (apiKey.revokedAt || (apiKey.expiresAt && isExpiredDate(apiKey.expiresAt))) return 'invalid_api_key';
  if (account.status !== 'active') return 'service_account_disabled';
  if (!apiKey.createdBy) return 'invalid_api_key';
  const issuer = accessFrom({ var: membershipActorVars(apiKey.createdBy, issuerMemberships) });
  const issuable = account.bindings.every(({ organizationId, role }) => {
    const organization = organizations.find(({ id }) => id === organizationId);
    return organization !== undefined && mayManageServiceAccount(issuer, organization, role);
  });
  return issuable ? null : 'invalid_api_key';
}
