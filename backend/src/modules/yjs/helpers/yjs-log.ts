// review:unreviewed

import { isProduct, type YjsDocKey } from 'shared';
import { isRecord } from 'shared/utils/as-record';

// Database-free: the relay shares this file through `#/`.

/** `pg_notify` channel for append and retirement wake-ups (no payload content); HTTP pushes and relay appends notify after commit. */
export const yjsLogChannel = 'yjs_log';

/** Keeps a notice with the longest keys and ids below the 8,000-byte `pg_notify` payload limit. */
export const yjsLogNoticeMaxIds = 200;

/** The largest update the log takes: the relay socket's cap on one frame. */
export const yjsMaxUpdateBytes = 2 * 1024 * 1024;

/** Maximum combined base + log bytes per document; every handshake, compaction, and outside write merges the full state. */
export const yjsMaxDocumentBytes = 8 * 1024 * 1024;

/** Maximum outside write ids per materialize request; exceeding this returns 400. */
export const yjsMaxOutsideWriteIds = 10_000;

/** Base64url-encoded, a third larger, a chunk stays under the API's 1 MB JSON body limit. */
export const yjsHttpChunkBytes = 512 * 1024;

/** One logged update, in arrival order; `userId` is its sender, null for an outside write. */
export interface LogRow {
  id: number;
  payload: Uint8Array;
  userId: string | null;
  /** When the log took it, as an ISO string. */
  createdAt: string;
}

/** A document in one consistent read: the base state under its seed id, and every log row not folded into it. */
export interface YjsDocumentRead {
  seedId: string;
  base: Uint8Array;
  rows: LogRow[];
}

/** Append or retirement notice carrying keys only; relays act on any un-relayed row because batch rows can commit out of id order. */
export type LogNotice = YjsDocKey & ({ logIds: number[] } | { retired: true });

/** Encodes a notice with short keys to stay far below the 8,000-byte `pg_notify` payload limit. */
export function encodeLogNotice(notice: LogNotice): string {
  const key = { o: notice.organizationId, e: notice.entityType, i: notice.entityId };
  if ('retired' in notice) return JSON.stringify({ ...key, retired: true });
  return JSON.stringify({ ...key, ids: notice.logIds });
}

const isKey = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const isLogId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/** The notice in a payload, or null for anything else; never throws, because any database session may notify. */
export function decodeLogNotice(payload: string): LogNotice | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const { o, e, i, ids, retired } = parsed;
  if (!isKey(o) || !isKey(e) || !isProduct(e) || !isKey(i)) return null;
  const key = { organizationId: o, entityType: e, entityId: i };
  if (retired === true) return { ...key, retired: true };
  return Array.isArray(ids) && ids.length > 0 && ids.every(isLogId) ? { ...key, logIds: ids } : null;
}
