// review:unreviewed

import { queryOptions } from '@tanstack/react-query';
import { fromBase64UrlEncoded, toBase64UrlEncoded } from 'lib0/buffer';
import { getYjsToken, pullYjsDocument, pushYjsUpdate } from 'sdk';
import type { ProductEntityType, YjsDocRef } from 'shared';
import { yjsTokenRenewMs } from 'shared/documents/yjs-protocol';
import { ApiError } from '~/lib/api';
import type { ParkReason } from '~/query/local-user-db';
import { retryDelayMs } from '~/query/writes/mutation-retry';

/** Terminal server rejection from a WebSocket close, HTTP route, or token endpoint. */
export type FinalAnswer = Exclude<ParkReason, 'replaced'>;

export const yjsTokenKeys = { entity: (entityType: ProductEntityType, entityId: string) => ['yjs', 'token', entityType, entityId] as const };

/** Maps terminal token errors: 403 (`denied`) or 404 (`deleted`). */
export const yjsTokenRefusal = (error: unknown): FinalAnswer | null => {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 404) return 'deleted';
  return error.status === 403 ? 'denied' : null;
};

/** Returns null on a terminal token rejection even if stale token data remains cached. */
export const usableToken = (data: string | undefined, error: unknown) => (yjsTokenRefusal(error) ? null : (data ?? null));

/** Query options for fetching and renewing a document's relay access token. */
export const yjsTokenQueryOptions = ({ entityType, entityId, tenantId, organizationId }: YjsDocRef) =>
  queryOptions({
    queryKey: yjsTokenKeys.entity(entityType, entityId),
    queryFn: async ({ signal }) => {
      const { token } = await getYjsToken({ path: { tenantId, organizationId }, query: { entityType, entityId }, signal });
      return token;
    },
    staleTime: yjsTokenRenewMs,
    // Override app default because browsers throttle renewal timers in background tabs.
    refetchOnWindowFocus: true,
    retry: (count, error) => !yjsTokenRefusal(error) && count < 3,
    // Respect 429 `Retry-After` headers.
    retryDelay: retryDelayMs,
    // Never persist bearer tokens; suppress global toast because collaborative mode disables gracefully.
    meta: { persist: false, suppressGlobalErrorToast: true },
  });

/** Pulls server updates newer than `stateVector`. */
export const pullYjsDiff = async ({ entityType, entityId, tenantId, organizationId }: YjsDocRef, stateVector: Uint8Array) => {
  const body = { entityType, entityId, stateVector: toBase64UrlEncoded(stateVector) };
  const answer = await pullYjsDocument({ path: { tenantId, organizationId }, body });
  return { seedId: answer.seedId, update: fromBase64UrlEncoded(answer.update), stateVector: fromBase64UrlEncoded(answer.stateVector) };
};

/** Pushes a single update (max 512 KB) for `seedId`. */
export const pushYjsDiff = async ({ entityType, entityId, tenantId, organizationId }: YjsDocRef, seedId: string, update: Uint8Array) => {
  const body = { entityType, entityId, seedId, update: toBase64UrlEncoded(update) };
  await pushYjsUpdate({ path: { tenantId, organizationId }, body });
};
