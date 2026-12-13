// review status:unreviewed

import type { YjsDocRef } from 'shared';
import type { DbContext } from '#/core/context';
import type { UserId } from '#/db/utils/ids';
import { yjsMaxDocumentBytes, yjsMaxUpdateBytes } from '#/modules/yjs/helpers/yjs-log';
import { classifyUpdate } from '#/modules/yjs/helpers/yjs-state';
import { findYjsDocumentBytes, findYjsDocumentGeneration, insertYjsUpdate } from '#/modules/yjs/yjs-queries';

/** An append's outcome: `empty` logs nothing and loses nothing; `no-document` means never seeded or retired. */
export type AppendResult =
  | { status: 'appended'; id: number }
  | { status: 'empty' }
  | { status: 'malformed' | 'too-large' | 'no-document' }
  | { status: 'reseeded'; generation: string };

export interface AppendYjsUpdateOpts {
  doc: YjsDocRef;
  update: Uint8Array;
  /** The update's sender, whom a materialization may credit; null for an outside write. */
  userId: UserId | null;
  /** The generation the update extends: a client's own, or the one an outside write just read. */
  generation: string;
  /** The most bytes the document can hold now, from a caller that keeps count; absent = the append reads the size. */
  maxHeldBytes?: number;
}

/**
 * The one way into the log; an update over `yjsMaxUpdateBytes`, undecodable or empty is answered before any query.
 * Runs under the document's tenant context and sends no notice: each caller tells the relays of the row itself.
 */
export async function appendYjsUpdate(ctx: DbContext, { doc, update, userId, generation, maxHeldBytes }: AppendYjsUpdateOpts): Promise<AppendResult> {
  if (update.length > yjsMaxUpdateBytes) return { status: 'too-large' };
  const kind = classifyUpdate(update);
  if (kind === 'malformed') return { status: 'malformed' };
  if (kind === 'empty') return { status: 'empty' };

  const document = await findYjsDocumentGeneration(ctx, { doc });
  if (!document) return { status: 'no-document' };
  if (document.generation !== generation) return { status: 'reseeded', generation: document.generation };
  const fits = (heldBytes: number) => heldBytes + update.length <= yjsMaxDocumentBytes;
  const knownToFit = maxHeldBytes !== undefined && fits(maxHeldBytes);
  if (!knownToFit && !fits(await findYjsDocumentBytes(ctx, { doc }))) return { status: 'too-large' };

  const row = await insertYjsUpdate(ctx, { doc, userId, payload: update });
  return { status: 'appended', id: row.id };
}
