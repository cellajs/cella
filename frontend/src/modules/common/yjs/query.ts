import { queryOptions } from '@tanstack/react-query';
import { fromBase64UrlEncoded, toBase64UrlEncoded } from 'lib0/buffer';
import { getYjsToken, pullYjsDocument, pushYjsUpdate } from 'sdk';
import type { ProductEntityType, YjsDocScope } from 'shared';
import { yjsTokenRenewMs } from 'shared/documents/yjs-protocol';
import { ApiError } from '~/lib/api';

export const yjsTokenKeys = { entity: (entityType: ProductEntityType, entityId: string) => ['yjs', 'token', entityType, entityId] as const };

/** Why the backend refuses a token, which no retry changes: `denied` for a 403 (no edit rights), `deleted` for a 404 (entity gone), else null. */
export const yjsTokenRefusal = (error: unknown) => {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 404) return 'deleted';
  return error.status === 403 ? 'denied' : null;
};

/** A rate limit's `Retry-After`, which an earlier retry would only spend; react-query's own backoff for any other failure. */
const yjsTokenRetryDelay = (count: number, error: unknown) => {
  const seconds = error instanceof ApiError && error.status === 429 ? Number(error.retryAfter) : Number.NaN;
  return seconds > 0 ? seconds * 1000 : Math.min(1000 * 2 ** count, 30_000);
};

/**
 * The Yjs token for one entity, refreshed before it expires: the connection sends the fresh token on its open socket,
 * where it moves the relay's deadline, and a reconnect carries it.
 */
export const yjsTokenQueryOptions = ({ entityType, entityId, tenantId, organizationId }: YjsDocScope) =>
  queryOptions({
    queryKey: yjsTokenKeys.entity(entityType, entityId),
    queryFn: async ({ signal }) => {
      const { token } = await getYjsToken({ path: { tenantId, organizationId }, query: { entityType, entityId }, signal });
      return token;
    },
    // Each connection's renewal timer fetches a fresh token once this has passed.
    staleTime: yjsTokenRenewMs,
    // Overrides the app-wide `false`: backgrounded tabs throttle that timer, so refetch on focus when stale.
    refetchOnWindowFocus: true,
    retry: (count, error) => !yjsTokenRefusal(error) && count < 3,
    retryDelay: yjsTokenRetryDelay,
    // A bearer token, never persisted; no global error toast, since collaborative mode stays disabled on failure.
    meta: { persist: false, suppressGlobalErrorToast: true },
  });

/** What the server holds of a document that `stateVector` lacks, with the document's generation and the server's state vector. */
export const pullYjsDiff = async ({ entityType, entityId, tenantId, organizationId }: YjsDocScope, stateVector: Uint8Array) => {
  const body = { entityType, entityId, stateVector: toBase64UrlEncoded(stateVector) };
  const answer = await pullYjsDocument({ path: { tenantId, organizationId }, body });
  return { generation: answer.generation, update: fromBase64UrlEncoded(answer.update), stateVector: fromBase64UrlEncoded(answer.stateVector) };
};

/** Appends one update of at most 512 KB, made in `generation`; resolves once the server holds it. */
export const pushYjsDiff = async ({ entityType, entityId, tenantId, organizationId }: YjsDocScope, generation: string, update: Uint8Array) => {
  const body = { entityType, entityId, generation, update: toBase64UrlEncoded(update) };
  await pushYjsUpdate({ path: { tenantId, organizationId }, body });
};
