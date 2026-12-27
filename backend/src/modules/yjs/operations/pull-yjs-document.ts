// review:unreviewed

import type { ProductEntityType } from 'shared';
import * as Y from 'yjs';
import { AppError } from '#/core/app-error';
import type { OrgContext } from '#/core/context';
import { tenantWrite } from '#/db/tenant-transaction';
import { mergeLog } from '#/modules/yjs/helpers/yjs-state';
import { authorizeYjsEditor } from '#/modules/yjs/operations/authorize-yjs-editor';
import { seedYjsDocument } from '#/modules/yjs/operations/seed-yjs-document';
import { findYjsDocument } from '#/modules/yjs/yjs-queries';
import { log } from '#/utils/logger';

const emptyUpdate = Y.encodeStateAsUpdate(new Y.Doc());

function isStateVector(bytes: Uint8Array): boolean {
  try {
    Y.decodeStateVector(bytes);
    return true;
  } catch {
    return false;
  }
}

interface PullYjsDocumentOpts {
  entityType: ProductEntityType;
  entityId: string;
  stateVector: Uint8Array;
}

interface PulledYjsDocument {
  seedId: string;
  /** What the caller lacks, as one update: every missing struct and the whole delete set. */
  update: Uint8Array;
  /** Server state vector for computing the caller's missing updates. */
  stateVector: Uint8Array;
}

/**
 * Returns missing document updates for clients unable to reach the relay, seeding uninitialized documents without stamping activity.
 * @throws AppError 403 or 404 from `authorizeYjsEditor`, 404 if deleted before seed, or 400 on undecodable state vector or description.
 */
export async function pullYjsDocumentOp(ctx: OrgContext, { entityType, entityId, stateVector }: PullYjsDocumentOpts): Promise<PulledYjsDocument> {
  const doc = await authorizeYjsEditor(ctx, { entityType, entityId });
  if (!isStateVector(stateVector)) {
    throw new AppError(400, 'invalid_request', 'warn', { entityType, meta: { reason: 'The state vector does not decode' } });
  }

  const document = await tenantWrite(ctx, async (txCtx) => {
    const found = await findYjsDocument(txCtx, { doc });
    if (found) return found;
    // BlockNote loads on the first seed only.
    const { buildYjsSeed } = await import('shared/documents/yjs-seed');
    // A failed conversion opens no document: an empty one would replace the description at the next write.
    const toSeed = (description: string | null) => {
      try {
        return buildYjsSeed(doc, description);
      } catch (err) {
        log.warn('The description does not convert: its document does not open', { entityType, entityId: doc.entityId, err });
        throw new AppError(400, 'invalid_request', 'warn', { entityType, meta: { reason: 'The description does not convert' } });
      }
    };
    return seedYjsDocument(txCtx, { doc, toSeed });
  });
  // Deleted between the authorization and the seed: a deleted entity's document must not come back.
  if (!document) throw new AppError(404, 'not_found', 'warn', { entityType });

  const state = mergeLog(document.base, document.rows).state ?? emptyUpdate;
  return { seedId: document.seedId, update: Y.diffUpdate(state, stateVector), stateVector: Y.encodeStateVectorFromUpdate(state) };
}
