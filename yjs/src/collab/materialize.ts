// review:unreviewed

import type { YjsDocKey, YjsDocRef } from 'shared';
import type { YjsRefusal } from 'shared/documents/yjs-protocol';
import { stateToBlocksJson } from '#/modules/yjs/helpers/description-update';
import type { YjsMaterializeRequest } from '#/modules/yjs/yjs-schema';
import { docKey } from '../constants';
import { env } from '../env';
import { log } from '../lib/pino';

/**
 * Only `ok` lets compaction fold the log into the base.
 * `gone` (410): the entity no longer exists in the document's tenant; a finish or the sweep deletes the document.
 */
export type MaterializeResult = 'ok' | 'gone' | 'retry' | YjsRefusal;

/** How long a materialize request may take before it counts as a retry: the caller holds the document lock. */
const materializeTimeoutMs = 10_000;

const problemType = (res: Response): Promise<unknown> =>
  res.json().then(
    (body: unknown) => (body && typeof body === 'object' && 'type' in body ? body.type : null),
    () => null,
  );

/**
 * Posts blocks JSON to the backend's materialize route; a 400 is `too-deep` only when its body names the depth.
 * @param editors The window's senders, newest first.
 * @param outsideWriteIds Outside writes the merge holds; a 409 (a retry) means an outside write committed during the POST.
 * @param editedAt When the log took the newest update of the editors.
 */
export async function postMaterialize(
  doc: YjsDocRef,
  editors: string[],
  description: string,
  outsideWriteIds: number[],
  editedAt: string,
): Promise<MaterializeResult> {
  try {
    const res = await fetch(`${env.BACKEND_INTERNAL_URL}/internal/yjs/materialize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-yjs-relay-secret': env.YJS_RELAY_SECRET },
      body: JSON.stringify({
        entityType: doc.entityType,
        entityId: doc.entityId,
        tenantId: doc.tenantId,
        organizationId: doc.organizationId,
        editors,
        editedAt,
        outsideWriteIds,
        description,
      } satisfies YjsMaterializeRequest),
      signal: AbortSignal.timeout(materializeTimeoutMs),
    });
    if (res.ok) return 'ok';
    if (res.status === 410) {
      log.warn(`Materialize: ${docKey(doc)} no longer exists, dropping its log`);
      return 'gone';
    }

    const refusal: YjsRefusal | null =
      res.status === 413 ? 'too-large' : res.status === 400 && (await problemType(res)) === 'nested_too_deep' ? 'too-deep' : null;
    log.warn(`Materialize refused for ${docKey(doc)}`, { status: res.status, refusal });
    return refusal ?? 'retry';
  } catch (err) {
    log.warn(`Materialize unreachable for ${docKey(doc)}`, { err });
    return 'retry';
  }
}

/** Converts a Y.Doc state to blocks JSON; null, logged, when the state does not parse. */
export function stateToBlocksJsonOrNull(state: Uint8Array, doc: YjsDocKey): string | null {
  try {
    return stateToBlocksJson(state);
  } catch (err) {
    log.error(`Compaction: unparseable state for ${docKey(doc)}, keeping the log`, { err });
    return null;
  }
}
