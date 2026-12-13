// review status:unreviewed

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProductEntityType } from 'shared';
import { yjsFragmentName } from 'shared/documents/yjs-protocol';
import type * as Y from 'yjs';
import { cachedEntityName, firstLineOf, firstLineOfUpdates, yDocLabel } from '~/modules/common/yjs/ydoc-label';
import { type UnstoredYDoc, watchUnstoredYDocs } from '~/modules/common/yjs/yjs-connections';
import { loadYDoc, type UnsavedYDoc, watchUnsavedYDocs } from '~/modules/common/yjs/yjs-store';
import { Button } from '~/modules/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/modules/ui/dialog';
import { getLocalUserDb, type UnsaveableReason } from '~/query/local-user-db';

/** A document whose edits no server holds. */
export interface UnsavedEdit {
  /** Stable per entry: one document can be listed stored and parked at once. */
  key: string;
  entityId: string;
  /** Unknown for edits held in memory only. */
  entityType?: ProductEntityType;
  /** Why the edits can never be saved, once parked; null while they can still save. */
  parkReason: UnsaveableReason | null;
  /** The live document, for edits held in memory only. */
  yDoc?: Y.Doc;
}

/** Stored documents with unsynced edits, parked ones, then in-memory edits no stored row lists already. */
function combine(stored: UnsavedYDoc[], unstored: UnstoredYDoc[]): UnsavedEdit[] {
  const seen = new Map<string, number>();
  const withKey = (edit: Omit<UnsavedEdit, 'key'>): UnsavedEdit => {
    const base = `${edit.parkReason ?? 'unsynced'}:${edit.entityType ?? ''}:${edit.entityId}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return { ...edit, key: count > 1 ? `${base}#${count}` : base };
  };
  const listed = stored.map(({ entityType, entityId, parkReason }) => withKey({ entityType, entityId, parkReason }));
  const storedIds = new Set(stored.filter((doc) => !doc.parkReason).map((doc) => doc.entityId));
  const inMemory = unstored.filter((doc) => !storedIds.has(doc.entityId)).map(({ entityId, yDoc }) => withKey({ entityId, yDoc, parkReason: null }));
  return [...listed, ...inMemory];
}

/** The edits sign-out would discard, kept live while saves complete; undefined until both watchers answer. */
function useUnsavedEdits(): UnsavedEdit[] | undefined {
  const [stored, setStored] = useState<UnsavedYDoc[]>();
  const [unstored, setUnstored] = useState<UnstoredYDoc[]>();

  useEffect(() => watchUnsavedYDocs(setStored), []);
  useEffect(() => watchUnstoredYDocs(setUnstored), []);

  // Memoized by hand: without the compiler, a new array per render would loop the gate's `onChange` effect.
  return useMemo(() => (stored && unstored ? combine(stored, unstored) : undefined), [stored, unstored]);
}

async function readFirstLine({ entityId, entityType, parkReason, yDoc }: Omit<UnsavedEdit, 'key'>): Promise<string | null> {
  if (yDoc) return firstLineOf(yDoc.getXmlFragment(yjsFragmentName));
  if (!entityType) return null;
  if (parkReason) {
    const row = await getLocalUserDb()?.unsaveableYDocs.where('[entityType+entityId]').equals([entityType, entityId]).last();
    return row ? firstLineOfUpdates([row.state]) : null;
  }
  const loaded = await loadYDoc({ entityType, entityId });
  return loaded ? firstLineOfUpdates(loaded.updates) : null;
}

function UnsavedEditItem({ edit }: { edit: UnsavedEdit }) {
  const { t } = useTranslation();
  const { entityId, entityType, parkReason, yDoc } = edit;
  const [firstLine, setFirstLine] = useState<string | null>(null);

  // The cache names most entities; a first line names the rest, read once per document.
  useEffect(() => {
    if (cachedEntityName(entityId, entityType)) return;
    let current = true;
    readFirstLine({ entityId, entityType, parkReason, yDoc }).then(
      (line) => current && setFirstLine(line),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [entityId, entityType, parkReason, yDoc]);

  return (
    <li className="flex items-baseline justify-between gap-3">
      <span className="truncate">{yDocLabel({ entityId, entityType, firstLine })}</span>
      <span className="text-muted-foreground shrink-0 text-xs">{parkReason ? t('c:cannot_save') : t('c:not_saved')}</span>
    </li>
  );
}

interface UnsavedEditsGateProps {
  /** Receives the live list: undefined until it is known, empty once nothing would be discarded. */
  onChange: (edits: UnsavedEdit[] | undefined) => void;
  /** Whether the dialog may show; it shows only while the list holds edits. */
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Loaded lazily by the sign-out page: it pulls in the Yjs connections and editor chunk the auth pages never load. */
export function UnsavedEditsGate({ onChange, open, onConfirm, onCancel }: UnsavedEditsGateProps) {
  const { t } = useTranslation();
  const edits = useUnsavedEdits();
  useEffect(() => onChange(edits), [edits, onChange]);

  if (!open || !edits?.length) return null;

  return (
    <Dialog open onOpenChange={(nextOpen) => !nextOpen && onCancel()}>
      <DialogContent className="sm:max-w-md">
        {/* Keep editing is the way out: the dialog has no close button */}
        <DialogHeader closeButton={false}>
          <DialogTitle>{t('c:confirm.sign_out_unsaved')}</DialogTitle>
        </DialogHeader>
        <DialogDescription>{t('c:sign_out_unsaved.text')}</DialogDescription>
        <ul className="flex max-h-60 flex-col gap-1.5 overflow-y-auto text-sm">
          {edits.map((edit) => (
            <UnsavedEditItem key={edit.key} edit={edit} />
          ))}
        </ul>
        <DialogFooter>
          <Button variant="secondary" onClick={onCancel}>
            {t('c:keep_editing')}
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            {t('c:sign_out_anyway')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
