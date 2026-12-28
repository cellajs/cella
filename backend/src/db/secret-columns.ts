// review:unreviewed

import { appSecretColumns, appSecretLookingColumns } from '#/db/secret-columns.app';
import type { productColumns } from '#/db/utils/product-columns';
import type { shareColumns } from '#/db/utils/share-columns';

/**
 * Never in a response, a log, the CDC row image or the rows `dispatchMutation` hands out.
 * This module imports only the app's leaf at runtime: every importer reads it without an import cycle.
 */
export const secretColumnsByTable = {
  api_keys: ['hash'],
  // An Assembly's status URL shows every signed file link of its volume, and its callback token.
  bundles: ['assemblies'],
  connections: ['privateJwk'],
  // Its keys open every push to the browser, and only the push sender reads it.
  devices: ['pushSubscription'],
  oauth_clients: ['secretHash'],
  // A Session's or an Interaction's payload stores the id its cookie carries in `jti`.
  oidc_payloads: ['payload'],
  passkey_challenges: ['challengeHash'],
  sessions: ['secretHash', 'steppedUpSecretHash', 'browserKeyHash'],
  signing_keys: ['privateJwk'],
  tokens: ['secretHash', 'singleUseToken'],
  totps: ['secret'],
  // Last to make TypeScript reject (TS2783) any app entry shadowing a template table.
  ...appSecretColumns,
} as const satisfies Record<string, readonly string[]>;

/**
 * Columns that match `secretColumnPattern` but hold no secret; a test fails on a match listed in neither map.
 * Move a column to `secretColumnsByTable` the moment its reason stops holding.
 */
export const secretLookingColumnsByTable = {
  // One-way ids the sessions response carries; the sessions list groups by `deviceIdHash`; `ipRegionCode` is the sign-in country.
  devices: ['deviceIdHash'],
  sessions: ['ipHash', 'ipSubnetHash', 'deviceIdHash', 'ipRegionCode'],
  // ISO codes of a region and a language.
  organizations: ['regionCode', 'defaultLanguageCode'],
  users: ['languageCode'],
  // The public half of a passkey, which verifies a sign-in and signs nothing.
  passkeys: ['publicKey'],
  // The bucket a limiter counts in; no response serves the table.
  rate_limits: ['key'],
  ...appSecretLookingColumns,
} as const satisfies Record<string, readonly string[]>;

/** Columns a spread adds that match `secretColumnPattern` but stay in every response: a reader of the row copies its `linkCode` as the link. */
export const spreadSecretLookingColumns = ['linkCode'] as const satisfies readonly (keyof ReturnType<typeof productColumns>)[];

/** Columns only the server reads, in whichever table has them: never in a response or the CDC row image; logs keep them. */
export const serverOnlyColumns = ['keywords', 'sharedBy', 'revokedBy'] as const satisfies readonly (
  | keyof (ReturnType<typeof productColumns> & ReturnType<typeof shareColumns>)
  // Sessions and API keys keep it for the audit trail: a response identifies no writer by its raw id.
  | 'revokedBy'
)[];

export type ServerOnlyColumn = (typeof serverOnlyColumns)[number];

/** A column name that ends like a stored secret; the reference `tokenId` and the stamp `hashedAt` do not match. */
export const secretColumnPattern = /(hash|secret|jwk|token|password|key|code|pin|otp|pem|credentials?)$/i;

export type SecretColumnTable = keyof typeof secretColumnsByTable;

/** The secret column names of a table, `never` for a table without any. */
export type SecretColumnsOf<TName extends string> = TName extends SecretColumnTable ? (typeof secretColumnsByTable)[TName][number] : never;

/** The runtime twin of `SecretColumnsOf`: empty for a table without secret columns. */
export const secretColumnsOf = (tableName: string): readonly string[] => {
  const columnsByAnyTable: Partial<Record<string, readonly string[]>> = secretColumnsByTable;
  return columnsByAnyTable[tableName] ?? [];
};
