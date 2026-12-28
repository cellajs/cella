// review:unreviewed

import { z } from '@hono/zod-openapi';
import type { JSONWebKeySet } from 'jose';
import { parseJson } from 'shared/utils/parse-json';
import { AppError } from '#/core/app-error';
import { guardedFetch } from '#/lib/guarded-fetch';

/** Max age of a cached key set, which bounds how long a withdrawn key keeps working. */
const keySetMaxAgeMs = 60 * 60 * 1000;

/** How long the last read is reused, also a failed one: an unknown `kid` cannot make the app fetch per request. */
const lastReadReuseMs = 30 * 1000;

const keySetSchema = z.object({ keys: z.array(z.unknown()).max(100) });

/** The RSA key members RS256 verification reads; a key of another type cannot verify and is dropped. */
const rsaSigningKeySchema = z.object({
  kty: z.literal('RSA'),
  n: z.string().max(4096),
  e: z.string().max(16),
  kid: z.string().max(1024).optional(),
  alg: z.literal('RS256').optional(),
  use: z.literal('sig').optional(),
});

/** The other side of an LTI connection: a platform's connection or an LTI tool's registration. */
interface LtiSigner {
  /** The connection or registration id. */
  id: string;
  jwksUri: string;
  /** Extra metadata added to errors on failed reads, e.g. `{ connectionId }`. */
  meta: Record<string, string>;
}

/** `good` is the last set read whole; `read` is the last read, in flight or settled, which concurrent callers share. */
interface KeySetState {
  good?: { keySet: JSONWebKeySet; readAt: number };
  read?: { promise: Promise<JSONWebKeySet>; startedAt: number };
}

/** Per signer and address, in this process. */
const keySets = new Map<string, KeySetState>();

const keySetUnavailable = (reason: string, signer: LtiSigner) =>
  new AppError(400, 'outbound_request_failed', 'warn', { meta: { reason, ...signer.meta } });

const fetchKeySet = async (signer: LtiSigner): Promise<JSONWebKeySet> => {
  const response = await guardedFetch(signer.jwksUri, { headers: { Accept: 'application/json' } });
  if (response.status !== 200) throw keySetUnavailable('key_set_status', signer);
  const parsed = keySetSchema.safeParse(parseJson(response.text));
  if (!parsed.success) throw keySetUnavailable('key_set_members', signer);
  return { keys: parsed.data.keys.flatMap((key) => rsaSigningKeySchema.safeParse(key).data ?? []) };
};

/**
 * Loads the RS256 keys an LTI connection's other side publishes; a fetch in flight or failed never replaces a good set.
 * @throws AppError 400 `outbound_request_failed` when the key set cannot be fetched, and what `guardedFetch` throws.
 */
export const loadLtiKeySet = async (signer: LtiSigner, kid: string | undefined): Promise<JSONWebKeySet> => {
  const cacheKey = `${signer.id} ${signer.jwksUri}`;
  const state = keySets.getOrInsertComputed(cacheKey, () => ({}));
  const { good, read } = state;
  const now = Date.now();
  if (good && now - good.readAt < keySetMaxAgeMs && (!kid || good.keySet.keys.some((key) => key.kid === kid))) return good.keySet;
  if (read && now - read.startedAt < lastReadReuseMs) return read.promise;

  const promise = fetchKeySet(signer).then((keySet) => {
    state.good = { keySet, readAt: now };
    return keySet;
  });
  state.read = { promise, startedAt: now };
  return promise;
};
