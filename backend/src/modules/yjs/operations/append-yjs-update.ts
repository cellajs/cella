// review:unreviewed

import type { YjsDocRef } from 'shared';
import type { DbContext } from '#/core/context';
import type { UserId } from '#/db/utils/ids';
import { yjsMaxDocumentBytes, yjsMaxUpdateBytes } from '#/modules/yjs/helpers/yjs-log';
import { classifyUpdate } from '#/modules/yjs/helpers/yjs-state';
import { findYjsDocumentBytes, insertYjsUpdate } from '#/modules/yjs/yjs-queries';

/** An append's outcome: `empty` logs nothing and loses nothing; `no-document` means never seeded or retired. */
export type AppendResult =
  | { status: 'appended'; id: number }
  | { status: 'empty' }
  | { status: 'malformed' | 'too-large' | 'no-document' }
  | { status: 'reseeded'; seedId: string };

export interface AppendYjsUpdateOpts {
  doc: YjsDocRef;
  update: Uint8Array;
  /** The update's sender, whom a materialization may credit; null for an outside write. */
  userId: UserId | null;
  /** The seed id the update extends: a client's own, or the one an outside write just read. */
  seedId: string;
  /** The most bytes the document can hold now, from a caller that keeps count; absent = the append reads the size. */
  maxHeldBytes?: number;
}

/**
 * The one way into the log; an update over `yjsMaxUpdateBytes`, undecodable or empty is answered before any query.
 * Runs in a transaction of the document's tenant and sends no notice: each caller tells the relays of the row itself.
 */
export async function appendYjsUpdate(ctx: DbContext, { doc, update, userId, seedId, maxHeldBytes }: AppendYjsUpdateOpts): Promise<AppendResult> {
  if (update.length > yjsMaxUpdateBytes) return { status: 'too-large' };
  const kind = classifyUpdate(update);
  if (kind === 'malformed') return { status: 'malformed' };
  if (kind === 'empty') return { status: 'empty' };

  const fits = (heldBytes: number) => heldBytes + update.length <= yjsMaxDocumentBytes;
  if (maxHeldBytes === undefined || !fits(maxHeldBytes)) {
    // Only the document the update extends is too large for it: any other answers its seed id below.
    const held = await findYjsDocumentBytes(ctx, { doc });
    if (held?.seedId === seedId && !fits(held.bytes)) return { status: 'too-large' };
  }

  const inserted = await insertYjsUpdate(ctx, { doc, seedId, userId, payload: update });
  if (inserted.seedId === null) return { status: 'no-document' };
  if (inserted.id === null) return { status: 'reseeded', seedId: inserted.seedId };
  return { status: 'appended', id: inserted.id };
}
