// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import type { Attachment } from 'sdk';
import { presignAttachmentUrls } from 'sdk/sdk.gen';
import { chunks } from 'shared/utils/chunks';
import type { CloudFileVariant } from '~/modules/attachment/file-url';
import { groupBy } from '~/modules/attachment/offline/group-by';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { subscribeLocalUserChange } from '~/query/local-user-db';

/** The id is denied or nonexistent: retrying in this session will not help. */
export class PresignRejectedError extends Error {
  constructor(attachmentId: string) {
    super(`Presign rejected for attachment ${attachmentId}`);
    this.name = 'PresignRejectedError';
  }
}

interface PendingRequest {
  /** The `memoKey` of the moment the URL was asked for. */
  key: string;
  attachmentId: string;
  variant: CloudFileVariant;
  tenantId: string;
  organizationId: string;
  resolve: (url: string) => void;
  reject: (error: unknown) => void;
}

const flushWindowMs = 10;
/** Well under the server's signed-URL lifetime, so a URL served from memory is still valid. */
const memoTtlMs = 60 * 60 * 1000;
/** Server-side cap on items per batch call. */
const maxItemsPerCall = 50;

const memo = new Map<string, { url: string; expiresAt: number }>();
const inflight = new Map<string, Promise<string>>();
let pending: PendingRequest[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let localUserSubscribed = false;

const pairKey = (attachmentId: string, variant: CloudFileVariant) => `${attachmentId}:${variant}`;

/** A signed URL names the file of its moment: a row whose file was replaced since then asks for another. */
const memoKey = (attachmentId: string, variant: CloudFileVariant) =>
  `${pairKey(attachmentId, variant)}:${findInCache<Attachment>('attachment', attachmentId)?.fileReplacedAt ?? ''}`;

/** Signed URLs are per-user: drop them when the signed-in account changes. */
function subscribeLocalUserOnce() {
  if (localUserSubscribed) return;
  localUserSubscribed = true;
  subscribeLocalUserChange(() => memo.clear());
}

/** All requests share one tenant and organization: the path comes from the first. */
async function sendChunk(requests: PendingRequest[]) {
  const { tenantId, organizationId } = requests[0];
  try {
    const path = { tenantId, organizationId };
    const body = { items: requests.map(({ attachmentId, variant }) => ({ attachmentId, variant })) };
    const response = await presignAttachmentUrls({ path, body });
    const urlByPair = new Map(response.results.map((item) => [pairKey(item.attachmentId, item.variant), item.url]));
    const rejected = new Set(response.refusedIds);

    for (const request of requests) {
      const pair = pairKey(request.attachmentId, request.variant);
      const url = urlByPair.get(pair);
      if (url) {
        memo.set(request.key, { url, expiresAt: Date.now() + memoTtlMs });
        request.resolve(url);
      } else if (rejected.has(request.attachmentId)) {
        request.reject(new PresignRejectedError(request.attachmentId));
      } else {
        request.reject(new Error(`No presigned URL returned for ${pair}`));
      }
    }
  } catch (error) {
    // Transport failure (offline, 401, rate limit): transient, unlike PresignRejectedError.
    for (const request of requests) request.reject(error);
  }
}

function flush() {
  flushTimer = null;
  const batch = pending;
  pending = [];

  for (const requests of groupBy(batch, (request) => `${request.tenantId}:${request.organizationId}`).values()) {
    for (const chunk of chunks(requests, maxItemsPerCall)) void sendChunk(chunk);
  }
}

/** Batches and memoizes requests; a denied or unknown id rejects with `PresignRejectedError`. */
export function getPresignedUrlBatched(attachmentId: string, variant: CloudFileVariant, tenantId: string, organizationId: string): Promise<string> {
  subscribeLocalUserOnce();

  const key = memoKey(attachmentId, variant);
  const cached = memo.get(key);
  if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.url);

  const existing = inflight.get(key);
  if (existing) return existing;

  if (!onlineManager.isOnline()) return Promise.reject(new Error('Offline: presigned URL unavailable'));

  const promise = new Promise<string>((resolve, reject) => {
    pending.push({ key, attachmentId, variant, tenantId, organizationId, resolve, reject });
    if (!flushTimer) flushTimer = setTimeout(flush, flushWindowMs);
  }).finally(() => inflight.delete(key));

  inflight.set(key, promise);
  return promise;
}

/** For tests only. */
export function resetPresignBatch() {
  memo.clear();
  inflight.clear();
  pending = [];
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
}
