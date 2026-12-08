import type { YjsDocScope } from 'shared';
import type { DbContext } from '#/core/context';
import type { UserId } from '#/db/utils/ids';
import { yjsMaxDocumentBytes, yjsMaxUpdateBytes } from '#/modules/yjs/helpers/yjs-log';
import { classifyUpdate } from '#/modules/yjs/helpers/yjs-state';
import { notifyYjsLog } from '#/modules/yjs/operations/notify-yjs-log';
import { findYjsDocumentGeneration, insertYjsUpdate } from '#/modules/yjs/yjs-queries';

/** An append's outcome: `empty` logs nothing and loses nothing; `no-document` means never seeded or retired. */
export type AppendResult =
  | { status: 'appended'; id: number }
  | { status: 'empty' }
  | { status: 'malformed' | 'too-large' | 'no-document' }
  | { status: 'stale-generation'; generation: string };

export interface AppendYjsUpdateOpts {
  doc: YjsDocScope;
  update: Uint8Array;
  /** The update's sender, whom a materialization may credit; null for a server-origin row. */
  userId: UserId | null;
  /** The generation the update extends: a client's own, or the one an outside write just read. */
  generation: string;
  /** False skips the `pg_notify`, for a caller that announces the append after its commit. */
  notify?: boolean;
}

/**
 * The one way into the log; an update over `yjsMaxUpdateBytes`, undecodable or empty is answered before any query.
 * Runs under the document's tenant context; with `notify`, relays hear of the row at commit, never after a rollback.
 */
export async function appendYjsUpdate(
  ctx: DbContext,
  { doc, update, userId, generation, notify = true }: AppendYjsUpdateOpts,
): Promise<AppendResult> {
  if (update.length > yjsMaxUpdateBytes) return { status: 'too-large' };
  const kind = classifyUpdate(update);
  if (kind === 'malformed') return { status: 'malformed' };
  if (kind === 'empty') return { status: 'empty' };

  const document = await findYjsDocumentGeneration(ctx, { doc });
  if (!document) return { status: 'no-document' };
  if (document.generation !== generation) return { status: 'stale-generation', generation: document.generation };
  if (document.bytes + update.length > yjsMaxDocumentBytes) return { status: 'too-large' };

  const row = await insertYjsUpdate(ctx, { doc, userId, payload: update });
  const { entityType, entityId, tenantId } = doc;
  if (notify) await notifyYjsLog(ctx, { notices: [{ tenantId, entityType, entityId, logIds: [row.id] }] });
  return { status: 'appended', id: row.id };
}
