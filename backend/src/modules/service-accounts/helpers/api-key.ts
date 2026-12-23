// review:unreviewed

import { randomInt } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { appConfig, sessionAccess } from 'shared';
import type { RequestContext } from '#/core/context';
import type { MembershipBase } from '#/modules/memberships/helpers/select';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import type { ApiKeyModel, InsertApiKeyModel } from '#/modules/service-accounts/api-keys-db';
import { mayManageServiceAccount } from '#/modules/service-accounts/helpers/organization-role';
import type { ServiceAccountModel } from '#/modules/service-accounts/service-accounts-db';
import { hashToken } from '#/utils/hash-token';
import { isExpiredDate } from '#/utils/is-expired-date';

const base62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const secretLength = 32;
const checksumLength = 6;

/** `sk` marks a secret key: it authenticates a service account. */
const keyStart = `${appConfig.slug}_sk_`;

type KeyMode = 'live' | 'test';

const isKeyMode = (value: string): value is KeyMode => value === 'live' || value === 'test';

/** What a well-formed key of this app says about itself. */
export interface ParsedApiKey extends Pick<InsertApiKeyModel, 'prefix' | 'last4' | 'hash'> {
  mode: KeyMode;
}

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

const keyPattern = new RegExp(`^${keyStart}(live|test)_([0-9A-Za-z]{${secretLength}})([0-9A-Za-z]{${checksumLength}})$`);

/** Generates `<app>_sk_live_<32 base62><6 base62 crc32>`; returns the plaintext (shown once) and its stored parts. */
export function generateApiKey(): { key: string; parsed: ParsedApiKey } {
  const mode: KeyMode = appConfig.mode === 'production' ? 'live' : 'test';
  const body = `${keyStart}${mode}_${randomBase62(secretLength)}`;
  const key = `${body}${checksumOf(body)}`;
  const parsed = parseApiKey(key);
  if (!parsed) throw new Error('Generated key failed its own parse');
  return { key, parsed };
}

/** Null for anything that is not a well-formed key of this app; the checksum rejects typos before a database lookup. */
export function parseApiKey(key: string): ParsedApiKey | null {
  const match = keyPattern.exec(key);
  if (!match) return null;
  const [, mode, secret, checksum] = match;
  if (!isKeyMode(mode)) return null;
  const body = `${keyStart}${mode}_${secret}`;
  if (checksumOf(body) !== checksum) return null;
  return {
    mode,
    prefix: `${keyStart}${mode}_${secret.slice(0, 4)}`,
    last4: secret.slice(-4),
    hash: hashToken(key),
  };
}

/** The raw key from `Authorization: Bearer` or `x-api-key`, when the request carries one of this app's keys. */
export function apiKeyFrom(ctx: RequestContext): string | null {
  const bearer = ctx.req.header('authorization');
  const fromBearer = bearer?.toLowerCase().startsWith('bearer ') ? bearer.slice(7).trim() : null;
  const value = fromBearer ?? ctx.req.header('x-api-key')?.trim() ?? null;
  return value?.startsWith(`${appConfig.slug}_`) ? value : null;
}

/** Checks the headers only: no parsing, no lookup. */
export const hasApiKeyHeader = (ctx: RequestContext): boolean => apiKeyFrom(ctx) !== null;

/** Why a key does not authenticate its service account; the response to a revoked or expired key holds `invalid_api_key`. */
export type ApiKeyRejection = 'invalid_api_key' | 'revoked_api_key' | 'expired_api_key' | 'service_account_disabled';

/** A key, its service account, the organizations the account is bound in and the creator's memberships there. */
export interface KeyWithCreator {
  apiKey: Pick<ApiKeyModel, 'revokedAt' | 'expiresAt' | 'createdBy'>;
  account: Pick<ServiceAccountModel, 'status' | 'bindings'>;
  organizations: OrganizationModel[];
  creatorMemberships: MembershipBase[];
}

/**
 * Decides at each use whether a secret key, and every access token issued with it, still authenticates.
 * A key whose creator lost standing is rejected as a revoked one: the holder learns nothing of the creator.
 * @returns Why the key does not authenticate, or null while it does.
 */
export function apiKeyRejection({ apiKey, account, organizations, creatorMemberships }: KeyWithCreator): ApiKeyRejection | null {
  if (apiKey.revokedAt) return 'revoked_api_key';
  if (apiKey.expiresAt && isExpiredDate(apiKey.expiresAt)) return 'expired_api_key';
  if (account.status !== 'active') return 'service_account_disabled';
  if (!apiKey.createdBy) return 'invalid_api_key';
  const creator = sessionAccess(apiKey.createdBy, creatorMemberships);
  const issuable = account.bindings.every(({ organizationId, role }) => {
    const organization = organizations.find(({ id }) => id === organizationId);
    return organization !== undefined && mayManageServiceAccount(creator, organization, role);
  });
  return issuable ? null : 'invalid_api_key';
}
