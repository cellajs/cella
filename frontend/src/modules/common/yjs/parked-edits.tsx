// review:unreviewed

import i18n from 'i18next';
import { CopyIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { YjsDocKey } from 'shared';
import { yjsFragmentName } from 'shared/documents/yjs-protocol';
import * as Y from 'yjs';
import type { TKey } from '~/lib/i18n-locales';
import { CopiedIcon } from '~/modules/common/copied-icon';
import { toaster } from '~/modules/common/toaster/toaster';
import type { YDocWriter } from '~/modules/common/yjs/store-writer';
import { parkStoredYDoc } from '~/modules/common/yjs/stored-docs';
import { firstLineOf, yDocLabel } from '~/modules/common/yjs/ydoc-label';
import { Button } from '~/modules/ui/button';
import { getEntityQueryKeys, hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { getLocalUserDb, type ParkedYDocEntry, type ParkReason, type YDocEntry } from '~/query/local-user-db';
import { queryClient } from '~/query/query-client';

// Translation keys keep the stored `unsaveable` prefix.
const reasonTexts: Record<ParkReason, TKey> = {
  deleted: 'c:unsaveable_deleted.text',
  denied: 'c:unsaveable_denied.text',
  replaced: 'c:unsaveable_replaced.text',
  rejected: 'c:unsaveable_rejected.text',
};

interface ParkSource {
  yDoc: Y.Doc;
  writer: YDocWriter | null;
  unsaved: boolean;
}

/** Encodes the document synchronously before returning so callers can destroy `yDoc` immediately; falls back to memory if parking fails. */
export function parkEdits(
  source: ParkSource,
  docRef: YjsDocKey,
  reason: ParkReason,
  { notice = true }: { notice?: boolean } = {},
): Promise<ParkedYDocEntry | null> {
  const { writer, yDoc } = source;
  if (!source.unsaved) {
    writer?.drop().catch((error) => console.error('[yjs] Deleting a stored document failed:', error));
    return Promise.resolve(null);
  }
  const { entityType, entityId, organizationId } = docRef;
  const entry: ParkedYDocEntry = {
    entityType,
    entityId,
    organizationId,
    reason,
    state: Y.encodeStateAsUpdate(yDoc),
    at: Date.now(),
  };
  const parked = writer
    ? writer.park(reason).catch((error) => {
        console.error('[yjs] Parking edits failed, so the notice holds them:', error);
        return entry;
      })
    : Promise.resolve(entry);
  if (notice) parked.then(showParkedNotice).catch((error) => console.error('[yjs] Showing the notice for parked edits failed:', error));
  return parked;
}

/** Parks or deletes a stored document that has no active writer and shows its notice. */
export function parkStoredEdits(entry: YDocEntry, reason: ParkReason) {
  void parkStoredYDoc(entry, entry.seedId, reason)
    .then((parked) => parked && showParkedNotice(parked))
    .catch((error) => console.error('[yjs] Parking stored edits failed:', error));
}

export async function forgetParked(entry: ParkedYDocEntry | null): Promise<void> {
  if (entry?.id === undefined) return;
  await getLocalUserDb()?.unsaveableYDocs.delete(entry.id);
}

/** Shows a persistent parked-edits toast; lazy-loads BlockNote on first notice. */
export async function showParkedNotice(entry: ParkedYDocEntry): Promise<void> {
  const [{ yDocToBlocks }, { blocksForExport, getHeadlessEditor, writeBlocksToClipboard }] = await Promise.all([
    import('@blocknote/core/yjs'),
    import('~/modules/common/blocknote/helpers/blocknote-helpers'),
  ]);

  // Prepare export blocks ahead of time because Safari requires clipboard writes inside the click handler.
  const doc = new Y.Doc();
  let onCopy: (() => Promise<boolean>) | null = null;
  let firstLine: string | null = null;
  try {
    Y.applyUpdate(doc, entry.state);
    firstLine = firstLineOf(doc.getXmlFragment(yjsFragmentName));
    // Export filenames only so no storage keys or signed URLs leak to the clipboard.
    const blocks = blocksForExport(yDocToBlocks(getHeadlessEditor(), doc, yjsFragmentName));
    onCopy = () => writeBlocksToClipboard(blocks);
  } catch (error) {
    console.error('[yjs] Reading parked edits failed:', error);
  } finally {
    doc.destroy();
  }

  const id = `parked:${entry.id ?? `${entry.entityType}:${entry.entityId}:${entry.at}`}`;
  const name = yDocLabel({ entityId: entry.entityId, entityType: entry.entityType, firstLine });
  toaster.warning(i18n.t(reasonTexts[entry.reason], { name }), {
    id,
    timeout: 0,
    description: <NoticeActions onCopy={onCopy} onDiscard={() => discardParked(entry, id)} />,
  });
}

// Refetches the entity so server data replaces cached unsaved text guarded by its edit time.
async function discardParked(entry: ParkedYDocEntry, toastId: string) {
  toaster.close(toastId);
  await forgetParked(entry).catch((error) => console.error('[yjs] Discarding parked edits failed:', error));
  if (!hasEntityQueryKeys(entry.entityType)) return;
  const keys = getEntityQueryKeys(entry.entityType);
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: keys.detail.byId(entry.entityId) }),
    queryClient.invalidateQueries({ queryKey: keys.list.org(entry.organizationId) }),
  ]);
}

interface NoticeActionsProps {
  /** Returns whether the clipboard write succeeded; null if parked edits could not be decoded. */
  onCopy: (() => Promise<boolean>) | null;
  onDiscard: () => void;
}

function NoticeActions({ onCopy, onDiscard }: NoticeActionsProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<boolean | null>(null);

  return (
    <div className="flex flex-col gap-2">
      <p>{t('c:unsaveable_edits.text')}</p>
      <div className="text-foreground flex flex-wrap gap-2">
        <Button variant="outline" size="xs" disabled={!onCopy} onClick={() => onCopy?.().then(setCopied)}>
          <CopiedIcon copied={!!copied} icon={CopyIcon} />
          {copied ? t('c:copied') : copied === false ? t('c:copy_failed') : t('c:copy_resource', { resource: t('c:text') })}
        </Button>
        <Button variant="ghost" size="xs" onClick={onDiscard}>
          {t('c:discard')}
        </Button>
      </div>
    </div>
  );
}
