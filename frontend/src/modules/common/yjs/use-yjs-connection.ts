// review:unreviewed

import { useIsMutating } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useState } from 'react';
import type { YjsDocRef } from 'shared';
import { acquireConnection } from '~/modules/common/yjs/connection';
import { setStored } from '~/modules/common/yjs/connection-document';
import {
  connections,
  createOf,
  initialState,
  releaseConnection,
  useConnectionStore,
  type YjsConnection,
} from '~/modules/common/yjs/connection-state';
import { holdConnection } from '~/modules/common/yjs/document-hold';
import { yDocKeyString } from '~/modules/common/yjs/tab-channel';
import { watchLocalUserDb, type YDocKey } from '~/query/local-user-db';

/** Acquires a Yjs connection; stays alive through the unmount grace period and while unsaved edits remain. */
export function useYjsConnection({
  enabled,
  offlineSeed,
  entityType,
  entityId,
  tenantId,
  organizationId,
}: YjsDocRef & { enabled: boolean; offlineSeed?: YjsConnection['offlineSeed'] }) {
  const [conn, setConn] = useState<YjsConnection | null>(() => (enabled ? (connections.get(entityId) ?? null) : null));
  // Snapshot on open so later local updates to the cached description do not re-seed.
  const readOfflineSeed = useEffectEvent(() => offlineSeed);

  useEffect(() => {
    if (!enabled) {
      setConn(null);
      return;
    }
    setConn(acquireConnection({ entityType, entityId, tenantId, organizationId }, readOfflineSeed()));
    return () => {
      releaseConnection(entityId);
      setConn(null);
    };
  }, [enabled, entityType, entityId, tenantId, organizationId]);

  const state = useConnectionStore((states) => states[entityId]) ?? initialState;

  if (!conn) return null;
  return {
    awareness: conn.parts.awareness,
    fragment: conn.parts.fragment,
    ...state,
    /** Marks the document for IndexedDB storage on focus so unopened editors store nothing. */
    setStored: () => setStored(conn),
    holdDocument: (blockIds: string[]) => holdConnection(conn, blockIds),
  };
}

/** True while the entity's create mutation is queued (token 404 is not a deletion). */
export const useCreatePending = (entityId: string) => useIsMutating(createOf(entityId)) > 0;

/** True when the document is stored locally; false while loading. */
export function useIsStoredYDoc({ entityType, entityId }: YDocKey): boolean {
  const id = yDocKeyString({ entityType, entityId });
  const [storedId, setStoredId] = useState<string | null>(null);

  useEffect(
    () =>
      watchLocalUserDb(
        (db) => db.yDocs.get([entityType, entityId]),
        undefined,
        (entry) => setStoredId(entry ? id : null),
      ),
    [entityType, entityId, id],
  );

  return storedId === id;
}
