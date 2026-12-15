// review:unreviewed

import i18n from 'i18next';
import { CopyIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { YjsDocRef } from 'shared';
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
import { getLocalUserDb, type ParkedYDocRecord, type ParkReason, type YDocRecord } from '~/query/local-user-db';
import { queryClient } from '~/query/query-client';

// The keys keep their stored name, `unsaveable`.
const reasonTexts: Record<ParkReason, TKey> = {
  deleted: 'c:unsaveable_deleted.text',
  denied: 'c:unsaveable_denied.text',
  replaced: 'c:unsaveable_replaced.text',
  refused: 'c:unsaveable_refused.text',
};

interface ParkSource {
  yDoc: Y.Doc;
  writer: YDocWriter | null;
  unsaved: boolean;
}

/**
 * The document is read before this returns: the caller may destroy the document right after.
 * Without a writer, or when parking fails, the notice holds the edits in memory.
 */
export function parkEdits(
  source: ParkSource,
  docRef: YjsDocRef,
  reason: ParkReason,
  { notice = true }: { notice?: boolean } = {},
): Promise<ParkedYDocRecord | null> {
  const { writer, yDoc } = source;
  if (!source.unsaved) {
    writer?.drop().catch((error) => console.error('[yjs] Deleting a stored document failed:', error));
    return Promise.resolve(null);
  }
  const { entityType, entityId, tenantId, organizationId } = docRef;
  const record: ParkedYDocRecord = {
    entityType,
    entityId,
    tenantId,
    organizationId,
    reason,
    state: Y.encodeStateAsUpdate(yDoc),
    at: Date.now(),
  };
  const parked = writer
    ? writer.park(reason).catch((error) => {
        console.error('[yjs] Parking edits failed, so the notice holds them:', error);
        return record;
      })
    : Promise.resolve(record);
  if (notice) parked.then(showParkedNotice).catch((error) => console.error('[yjs] Showing the notice for parked edits failed:', error));
  return parked;
}

/** Parks or drops a stored document with no writer started; a notice offers what it parked. */
export function parkStoredEdits(record: YDocRecord, reason: ParkReason) {
  void parkStoredYDoc(record, record.generation, reason)
    .then((parked) => parked && showParkedNotice(parked))
    .catch((error) => console.error('[yjs] Parking stored edits failed:', error));
}

export async function forgetParked(record: ParkedYDocRecord | null): Promise<void> {
  if (record?.id === undefined) return;
  await getLocalUserDb()?.unsaveableYDocs.delete(record.id);
}

/** Shows the notice with no timeout; BlockNote loads with the first notice, keeping the boot check light. */
export async function showParkedNotice(record: ParkedYDocRecord): Promise<void> {
  const [{ yDocToBlocks }, { copyBlocksToClipboard, getHeadlessEditor }] = await Promise.all([
    import('@blocknote/core/yjs'),
    import('~/modules/common/blocknote/helpers/blocknote-helpers'),
  ]);

  // The blocks are ready before the click: Safari requires the clipboard write inside the click handler.
  const doc = new Y.Doc();
  let blocks: string | null = null;
  let firstLine: string | null = null;
  try {
    Y.applyUpdate(doc, record.state);
    firstLine = firstLineOf(doc.getXmlFragment(yjsFragmentName));
    blocks = JSON.stringify(yDocToBlocks(getHeadlessEditor(), doc, yjsFragmentName));
  } catch (error) {
    console.error('[yjs] Reading parked edits failed:', error);
  } finally {
    doc.destroy();
  }

  const id = `parked:${record.id ?? `${record.entityType}:${record.entityId}:${record.at}`}`;
  const name = yDocLabel({ entityId: record.entityId, entityType: record.entityType, firstLine });
  toaster.warning(i18n.t(reasonTexts[record.reason], { name }), {
    id,
    timeout: 0,
    description: <NoticeActions onCopy={blocks ? () => copyBlocksToClipboard(blocks) : null} onDiscard={() => discardParked(record, id)} />,
  });
}

/** Refetches the entity: the stamp guard keeps the unsaved text in its cached rows against stream updates. */
async function discardParked(record: ParkedYDocRecord, toastId: string) {
  toaster.close(toastId);
  await forgetParked(record).catch((error) => console.error('[yjs] Discarding parked edits failed:', error));
  if (!hasEntityQueryKeys(record.entityType)) return;
  const keys = getEntityQueryKeys(record.entityType);
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: keys.detail.byId(record.entityId) }),
    queryClient.invalidateQueries({ queryKey: keys.list.org(record.organizationId) }),
  ]);
}

interface NoticeActionsProps {
  /** Resolves whether the clipboard took the text; null when the parked edits could not be read. */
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
          {copied ? t('c:copied') : copied === false ? t('c:copy_failed') : t('c:copy_text')}
        </Button>
        <Button variant="ghost" size="xs" onClick={onDiscard}>
          {t('c:discard')}
        </Button>
      </div>
    </div>
  );
}
