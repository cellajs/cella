// review:unreviewed

import { queryOptions } from '@tanstack/react-query';
import { fromBase64UrlEncoded, toBase64UrlEncoded } from 'lib0/buffer';
import { getYjsToken, pullYjsDocument, pushYjsUpdate } from 'sdk';
import type { ProductEntityType, YjsDocKey } from 'shared';
import { yjsTokenRenewMs } from 'shared/documents/yjs-protocol';
import { ApiError } from '~/lib/api';
import type { ParkReason } from '~/query/local-user-db';
import { retryDelayMs } from '~/query/writes/mutation-retry';

/** Terminal server rejection from a WebSocket close, HTTP route, or token endpoint. */
export type ServerEndReason = Exclude<ParkReason, 'replaced'>;

export const yjsTokenKeys = { entity: (entityType: ProductEntityType, entityId: string) => ['yjs', 'token', entityType, entityId] as const };

/** Maps terminal token errors: 403 (`denied`) or 404 (`deleted`). */
export const yjsTokenRejection = (error: unknown): ServerEndReason | null => {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 404) return 'deleted';
  return error.status === 403 ? 'denied' : null;
};

/** Returns null on a terminal token rejection even if stale token data remains cached. */
export const usableToken = (data: string | undefined, error: unknown) => (yjsTokenRejection(error) ? null : (data ?? null));

/** Query options for fetching and renewing a document's relay access token. */
export const yjsTokenQueryOptions = ({ entityType, entityId, organizationId }: YjsDocKey) =>
  queryOptions({
    queryKey: yjsTokenKeys.entity(entityType, entityId),
    queryFn: async ({ signal }) => {
      const { token } = await getYjsToken({ path: { organizationId }, query: { entityType, entityId }, signal });
      return token;
    },
    staleTime: yjsTokenRenewMs,
    // Override app default because browsers throttle renewal timers in background tabs.
    refetchOnWindowFocus: true,
    retry: (count, error) => !yjsTokenRejection(error) && count < 3,
    // Respect 429 `Retry-After` headers.
    retryDelay: retryDelayMs,
    // Never persist bearer tokens; suppress global toast because collaborative mode disables gracefully.
    meta: { persist: false, suppressGlobalErrorToast: true },
  });

/** Pulls server updates newer than `stateVector`. */
export const pullYjsDiff = async ({ entityType, entityId, organizationId }: YjsDocKey, stateVector: Uint8Array) => {
  const body = { entityType, entityId, stateVector: toBase64UrlEncoded(stateVector) };
  const response = await pullYjsDocument({ path: { organizationId }, body });
  return { seedId: response.seedId, update: fromBase64UrlEncoded(response.update), stateVector: fromBase64UrlEncoded(response.stateVector) };
};

/** Pushes a single update (max 512 KB) for `seedId`. */
export const pushYjsDiff = async ({ entityType, entityId, organizationId }: YjsDocKey, seedId: string, update: Uint8Array) => {
  const body = { entityType, entityId, seedId, update: toBase64UrlEncoded(update) };
  await pushYjsUpdate({ path: { organizationId }, body });
};
