import { appSecretColumns, appSecretLookingColumns } from '#/db/secret-columns.app';
import type { productColumns } from '#/db/utils/product-columns';
import type { shareColumns } from '#/db/utils/share-columns';

/**
 * Secret-bearing columns, by table name: the one declaration that four consumers derive from. `createSelectSchema`
 * omits them from every response schema, the log redaction list censors them in backend and worker logs, the CDC
 * worker strips them from the row image before it leaves the worker, and `dispatchMutation` from each row it hands a
 * handler. A leaf module on purpose, which every consumer reads without a cycle: at runtime it imports only the app's leaf.
 *
 * A test fails when a column anywhere in the schema matches `secretColumnPattern` and is listed in neither map, so a
 * new secret column cannot reach the wire or the logs by being forgotten.
 */
export const secretColumns = {
  api_keys: ['hash'],
  // An Assembly's status URL shows every signed file link of its volume, and its callback token.
  bundles: ['assemblies'],
  connections: ['privateJwk'],
  oauth_clients: ['secretHash'],
  // The OIDC provider's model state: a Session's or an Interaction's payload holds the id its cookie carries, as `jti`.
  oidc_payloads: ['payload'],
  passkey_challenges: ['challengeHash'],
  // The Web Push auth secret, which the pattern below cannot tell by name.
  push_subscriptions: ['auth'],
  sessions: ['secretHash', 'steppedUpSecretHash', 'browserKeyHash'],
  signing_keys: ['privateJwk'],
  tokens: ['secretHash', 'singleUseToken'],
  totps: ['secret'],
  // Last: an app entry for a template table overwrites its list, which TypeScript refuses (TS2783)
  ...appSecretColumns,
} as const satisfies Record<string, readonly string[]>;

/**
 * Columns whose name matches the pattern but that hold no secret, so the test accepts them. Each with its
 * reason; move a column to `secretColumns` the moment the reason stops holding.
 */
export const secretLookingColumns = {
  // The channel a counter row counts for.
  channel_counters: ['channelKey'],
  // One-way identifiers that group a user's own sessions; the sessions list shows them. `ipRegionCode` is the country
  // of the sign-in address.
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

/**
 * Secret columns a spread gives a table, by column name: a table that has one keeps it out of responses, logs and the
 * CDC row image as it keeps its `secretColumns`. `shareCode` (`shareColumns`) opens a shared row to whoever holds it.
 */
export const spreadSecretColumns = ['shareCode'] as const satisfies readonly (keyof ReturnType<typeof shareColumns>)[];

export type SpreadSecretColumn = (typeof spreadSecretColumns)[number];

/**
 * Product columns only the server reads: `keywords`, the search column `productColumns` gives every product table, which
 * its SQL filters on, and `sharedBy` of a shareable one, which `~unshare` checks. Response schemas, `servedColumns` and
 * `servedRow` leave them out, and the CDC worker strips them from the row image. They hold no secret, and logs keep them.
 */
export const serverOnlyColumns = ['keywords', 'sharedBy'] as const satisfies readonly (keyof (ReturnType<typeof productColumns> &
  ReturnType<typeof shareColumns>))[];

export type ServerOnlyColumn = (typeof serverOnlyColumns)[number];

/** A column name that ends like a stored secret. `tokenId` and `hashedAt` are references and stamps and do not match. */
export const secretColumnPattern = /(hash|secret|jwk|token|password|key|code|pin|otp|pem|credentials?)$/i;

export type SecretColumnTable = keyof typeof secretColumns;

/** The secret column names of a table, `never` for a table without any. */
export type SecretColumnsOf<TName extends string> = TName extends SecretColumnTable ? (typeof secretColumns)[TName][number] : never;

/** The runtime twin of `SecretColumnsOf`: empty for a table without secret columns. */
export const secretColumnsOf = (tableName: string): readonly string[] => (secretColumns as Record<string, readonly string[]>)[tableName] ?? [];
