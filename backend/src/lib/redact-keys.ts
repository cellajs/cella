// review:unreviewed

import { secretColumnsByTable } from '#/db/secret-columns';

/** Keys that carry a secret in transit but are no column: tokens, and the auth headers of a logged request. */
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
  'authorization',
  'cookie',
  'set-cookie',
  'x-embedded-session',
  'x-api-key',
  'x-cdc-secret',
  'x-yjs-relay-secret',
  'client_secret',
  'clientSecret',
];

/**
 * Keys whose value every log line redacts, at any depth. `code` stays visible: it is the WebSocket close code.
 * This file reads no env: CDC and the Yjs relay import it without loading the backend env.
 */
export const secretLogKeys: ReadonlySet<string> = new Set([...Object.values(secretColumnsByTable).flat(), ...transportKeys]);
