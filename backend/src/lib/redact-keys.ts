// review:unreviewed

import { secretColumnsByTable, spreadSecretColumns } from '#/db/secret-columns';

/** Keys that carry a secret in transit but are no column. */
const transportKeys = [
  'credentialId', // Passkey credentials
  'token',
  'accessToken',
  'refreshToken',
  'idToken',
  'codeVerifier',
  'sessionSecret',
  'nonce',
  'password',
];

/** Keep `code` visible: it is the WebSocket close code. */
const sensitiveLogKeys: string[] = [...new Set([...Object.values(secretColumnsByTable).flat(), ...spreadSecretColumns, ...transportKeys])];

/**
 * Pino redaction paths of every sensitive key, at the root and one level deep: fast-redact has no recursive wildcard.
 * This file reads no env: CDC and the Yjs relay import it without loading the backend env.
 */
export const redactPaths: string[] = sensitiveLogKeys.flatMap((key) => [key, `*.${key}`]);
