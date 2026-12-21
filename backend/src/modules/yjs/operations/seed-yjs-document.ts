// review:unreviewed

import type { YjsDocRef } from 'shared';
import type { YjsSeed } from 'shared/documents/yjs-seed';
import type { DbContext } from '#/core/context';
import type { YjsDocumentRead } from '#/modules/yjs/helpers/yjs-log';
import { findEntityDescription, findYjsDocument, insertYjsDocument } from '#/modules/yjs/yjs-queries';

interface SeedYjsDocumentOpts {
  /** The document, with the organization its row carries. */
  doc: YjsDocRef;
  /** Converts the stored description into the seed; a throw reaches the caller with nothing inserted. */
  toSeed: (description: string | null) => YjsSeed;
}

/**
 * Seeds the document in the caller's tenant transaction under FOR SHARE so concurrent seeds converge and outside writes serialize.
 * @returns null without inserting when the entity row is missing or deleted.
 */
export async function seedYjsDocument(ctx: DbContext, { doc, toSeed }: SeedYjsDocumentOpts): Promise<YjsDocumentRead | null> {
  const entity = await findEntityDescription(ctx, { doc });
  if (!entity) return null;
  await insertYjsDocument(ctx, { doc, ...toSeed(entity.description) });
  return findYjsDocument(ctx, { doc });
}
