// review:unreviewed

import { useIsMutating } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { countUnsentFiles } from '~/modules/attachment/offline/storage-service';
import { watchUnstoredYDocs } from '~/modules/common/yjs/connection-state';
import { listUnsavedYDocs } from '~/modules/common/yjs/stored-docs';
import { type LocalUserDatabase, watchLocalUserDb } from '~/query/local-user-db';
import { countStoredWrites } from '~/query/persister';
import { hasStx } from '~/query/writes/mutation-variables';

/** What the user's database holds and no server does. One transaction reads it: edits parked meanwhile are in one table or the other. */
export const readUnsaved = (db: LocalUserDatabase) =>
  db.transaction('r', [db.yDocs, db.unsaveableYDocs, db.meta, db.blobs], async () => ({
    documentIds: (await listUnsavedYDocs(db)).map(({ entityId }) => entityId),
    parked: await db.unsaveableYDocs.count(),
    writes: await countStoredWrites(db),
    files: await countUnsentFiles(db),
  }));

const nothingStored: Awaited<ReturnType<typeof readUnsaved>> = { documentIds: [], parked: 0, writes: 0, files: 0 };

/** The documents, writes and files a sign-out would discard, live while they are saved; undefined until both watchers answer. */
export function useUnsavedCount(): number | undefined {
  const [stored, setStored] = useState<typeof nothingStored>();
  const [unstoredIds, setUnstoredIds] = useState<string[]>();
  // A browser tab without a database holds its writes in memory alone.
  const pendingWrites = useIsMutating({ predicate: ({ state }) => hasStx(state.variables) });

  useEffect(() => watchLocalUserDb(readUnsaved, nothingStored, setStored), []);
  useEffect(() => watchUnstoredYDocs(setUnstoredIds), []);

  if (!stored || !unstoredIds) return undefined;
  const documents = new Set([...stored.documentIds, ...unstoredIds]).size;
  return documents + stored.parked + Math.max(stored.writes, pendingWrites) + stored.files;
}
