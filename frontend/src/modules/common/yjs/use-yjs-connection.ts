// review:unreviewed

import { useIsMutating } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useState } from 'react';
import type { YjsDocRef } from 'shared';
import { acquireConnection } from '~/modules/common/yjs/connection';
import { markStored } from '~/modules/common/yjs/connection-document';
import {
  connections,
  createOf,
  initialState,
  releaseConnection,
  useConnectionStore,
  type YjsConnection,
} from '~/modules/common/yjs/connection-state';
import { holdConnection } from '~/modules/common/yjs/document-hold';
import { watchLocalUserDb } from '~/modules/common/yjs/stored-docs';
import { yDocKeyString } from '~/modules/common/yjs/tab-channel';
import type { YDocKey } from '~/query/local-user-db';

/** The connection stays for a grace period after the last unmount, and while it holds unsaved edits. */
export function useYjsConnection({
  enabled,
  offlineSeed,
  entityType,
  entityId,
  tenantId,
  organizationId,
}: YjsDocRef & { enabled: boolean; offlineSeed?: YjsConnection['offlineSeed'] }) {
  const [conn, setConn] = useState<YjsConnection | null>(() => (enabled ? (connections.get(entityId) ?? null) : null));
  // Read as the connection opens: a later description is one the document wrote itself.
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
    /** Called on focus: a warm editor that was never focused stores nothing. */
    markStored: () => markStored(conn),
    holdDocument: (blockIds: string[]) => holdConnection(conn, blockIds),
  };
}

/** True while the entity's create is queued: the token route answers 404 for it, which reads as a deletion. */
export const useCreatePending = (entityId: string) => useIsMutating(createOf(entityId)) > 0;

/** Whether the device stores the document; false while unknown. */
export function useIsStoredYDoc({ entityType, entityId }: YDocKey): boolean {
  const id = yDocKeyString({ entityType, entityId });
  const [storedId, setStoredId] = useState<string | null>(null);

  useEffect(
    () =>
      watchLocalUserDb(
        (db) => db.yDocs.get([entityType, entityId]),
        undefined,
        (record) => setStoredId(record ? id : null),
      ),
    [entityType, entityId, id],
  );

  return storedId === id;
}
