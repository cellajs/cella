// review:unreviewed

import { queryOptions } from '@tanstack/react-query';
import { fromBase64UrlEncoded, toBase64UrlEncoded } from 'lib0/buffer';
import { getYjsToken, pullYjsDocument, pushYjsUpdate } from 'sdk';
import type { ProductEntityType, YjsDocRef } from 'shared';
import { yjsTokenRenewMs } from 'shared/documents/yjs-protocol';
import { ApiError } from '~/lib/api';
import type { ParkReason } from '~/query/local-user-db';
import { retryDelayMs } from '~/query/writes/mutation-retry';

/** A server's answer no retry changes, from a socket close, an HTTP route or the token route. */
export type FinalAnswer = Exclude<ParkReason, 'replaced'>;

export const yjsTokenKeys = { entity: (entityType: ProductEntityType, entityId: string) => ['yjs', 'token', entityType, entityId] as const };

/** Why the backend refuses a token for good: `denied` (403, no edit rights) or `deleted` (404, entity gone). */
export const yjsTokenRefusal = (error: unknown): FinalAnswer | null => {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 404) return 'deleted';
  return error.status === 403 ? 'denied' : null;
};

/** A refusal wins over a cached token: revoked access or a deletion disables collaborative mode. */
export const usableToken = (data: string | undefined, error: unknown) => (yjsTokenRefusal(error) ? null : (data ?? null));

/** Each renewed token goes out on the connection's open socket and moves the relay's deadline. */
export const yjsTokenQueryOptions = ({ entityType, entityId, tenantId, organizationId }: YjsDocRef) =>
  queryOptions({
    queryKey: yjsTokenKeys.entity(entityType, entityId),
    queryFn: async ({ signal }) => {
      const { token } = await getYjsToken({ path: { tenantId, organizationId }, query: { entityType, entityId }, signal });
      return token;
    },
    // Each connection's renewal timer refetches once the token is stale.
    staleTime: yjsTokenRenewMs,
    // Overrides the app-wide `false`: browsers throttle the renewal timer in background tabs.
    refetchOnWindowFocus: true,
    retry: (count, error) => !yjsTokenRefusal(error) && count < 3,
    // Waits out a 429's `Retry-After`: an earlier retry only spends the limit.
    retryDelay: retryDelayMs,
    // A bearer token, never persisted; no global error toast, since collaborative mode stays disabled on failure.
    meta: { persist: false, suppressGlobalErrorToast: true },
  });

/** Pulls what the server's document holds beyond `stateVector`. */
export const pullYjsDiff = async ({ entityType, entityId, tenantId, organizationId }: YjsDocRef, stateVector: Uint8Array) => {
  const body = { entityType, entityId, stateVector: toBase64UrlEncoded(stateVector) };
  const answer = await pullYjsDocument({ path: { tenantId, organizationId }, body });
  return { generation: answer.generation, update: fromBase64UrlEncoded(answer.update), stateVector: fromBase64UrlEncoded(answer.stateVector) };
};

/** Appends one update of at most 512 KB, made in `generation`; resolves once the server holds it. */
export const pushYjsDiff = async ({ entityType, entityId, tenantId, organizationId }: YjsDocRef, generation: string, update: Uint8Array) => {
  const body = { entityType, entityId, generation, update: toBase64UrlEncoded(update) };
  await pushYjsUpdate({ path: { tenantId, organizationId }, body });
};
