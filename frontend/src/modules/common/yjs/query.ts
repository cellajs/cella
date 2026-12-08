import { queryOptions } from '@tanstack/react-query';
import { fromBase64UrlEncoded, toBase64UrlEncoded } from 'lib0/buffer';
import { getYjsToken, pullYjsDocument, pushYjsUpdate } from 'sdk';
import type { ProductEntityType, YjsDocScope } from 'shared';
import { yjsTokenTtlMs } from 'shared/documents/yjs-protocol';
import { ApiError } from '~/lib/api';

/**
 * Refetched 20 seconds before the token expires, which leaves room for retries: the connection sends the fresh token on
 * its open socket, where it moves the relay's deadline, and a reconnect carries it.
 */
const yjsTokenRefetchMs = yjsTokenTtlMs - 20 * 1000;

export const yjsTokenKeys = { entity: (entityType: ProductEntityType, entityId: string) => ['yjs', 'token', entityType, entityId] as const };

/** Why the backend refuses a token, which no retry changes: `denied` for a 403 (no edit rights), `deleted` for a 404 (entity gone), else null. */
export const yjsTokenRefusal = (error: unknown) => {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 404) return 'deleted';
  return error.status === 403 ? 'denied' : null;
};

/** The Yjs token for one entity, refreshed before it expires. */
export const yjsTokenQueryOptions = ({ entityType, entityId, tenantId, organizationId }: YjsDocScope) =>
  queryOptions({
    queryKey: yjsTokenKeys.entity(entityType, entityId),
    queryFn: async ({ signal }) => {
      const { token } = await getYjsToken({ path: { tenantId, organizationId }, query: { entityType, entityId }, signal });
      return token;
    },
    staleTime: yjsTokenRefetchMs,
    refetchInterval: yjsTokenRefetchMs,
    refetchIntervalInBackground: true,
    // Overrides the app-wide `false`: backgrounded tabs throttle the interval, so refetch on focus when stale.
    refetchOnWindowFocus: true,
    retry: (count, error) => !yjsTokenRefusal(error) && count < 3,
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
