// review:unreviewed

import { useEffect, useState } from 'react';
import { attachmentIdOf } from 'shared/documents/text-from-block';
import { getBlockPendingUpload, type PendingUpload, subscribePendingUploads } from '~/modules/attachment/helpers/pending-uploads';
import { useCachedFileVersions } from '~/modules/attachment/query';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';

/** `gone`: the reference resolves to no file (deleted, denied, rejected by the media grammar). */
export type MediaFile = { status: 'loading' } | { status: 'ready'; src: string } | { status: 'pending'; pending: PendingUpload } | { status: 'gone' };

/** Resolves again when a file still on its uploader's device arrives or the row's file is replaced; `loading` until the current url resolves. */
export function useMediaFile(editor: CustomBlockNoteEditor, url: string, attachmentId: string): MediaFile {
  const [resolved, setResolved] = useState<{ url: string; attachmentId: string; file: MediaFile }>();
  const rowId = attachmentIdOf({ url, attachmentId });
  const fileVersion = useCachedFileVersions(rowId ? [rowId] : []);

  useEffect(() => {
    let active = true;
    let latest = 0;
    const resolve = async () => {
      const run = latest + 1;
      latest = run;
      const src = await Promise.resolve(editor.resolveFileUrl ? editor.resolveFileUrl(url) : url).catch(() => '');
      if (!active || run !== latest) return;
      const pending = getBlockPendingUpload({ url, attachmentId });
      const file: MediaFile = pending ? { status: 'pending', pending } : src ? { status: 'ready', src } : { status: 'gone' };
      setResolved({ url, attachmentId, file });
    };
    void resolve();
    const unsubscribe = subscribePendingUploads(() => void resolve());
    return () => {
      active = false;
      unsubscribe();
    };
  }, [editor, url, attachmentId, fileVersion]);

  return resolved?.url === url && resolved.attachmentId === attachmentId ? resolved.file : { status: 'loading' };
}
