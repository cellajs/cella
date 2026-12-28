// review:unreviewed

import { yjsDocKeySchema } from 'shared/documents/yjs-doc-key';
import { parseJson } from 'shared/utils/parse-json';
import { z } from 'zod';

// Free of the database and of `@hono/zod-openapi`: the relay shares this file through `#/`.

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
const logNoticeSchema = z.union([
  yjsDocKeySchema.extend({ retired: z.literal(true) }),
  yjsDocKeySchema.extend({ logIds: z.array(z.int().positive()).min(1) }),
]);

export type LogNotice = z.infer<typeof logNoticeSchema>;

/** The `pg_notify` payload of a notice. */
export const encodeLogNotice = (notice: LogNotice): string => JSON.stringify(notice);

/** The notice in a payload, or null for anything else; never throws, because any database session may notify. */
export const decodeLogNotice = (payload: string): LogNotice | null => logNoticeSchema.safeParse(parseJson(payload)).data ?? null;
