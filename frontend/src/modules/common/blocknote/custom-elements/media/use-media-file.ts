// review:unreviewed

import { useEffect, useState } from 'react';
import { getBlockPendingUpload, type PendingUpload, subscribePendingUploads } from '~/modules/attachment/helpers/pending-uploads';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';

/** `gone`: the reference resolves to no file (deleted, denied, refused by the media grammar). */
export type MediaFile = { status: 'loading' } | { status: 'ready'; src: string } | { status: 'pending'; pending: PendingUpload } | { status: 'gone' };

/** Resolves again when a file still on its uploader's device arrives. */
export function useMediaFile(editor: CustomBlockNoteEditor, url: string, attachmentId: string): MediaFile {
  const [file, setFile] = useState<MediaFile>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    let latest = 0;
    const resolve = async () => {
      const run = latest + 1;
      latest = run;
      const src = await Promise.resolve(editor.resolveFileUrl ? editor.resolveFileUrl(url) : url).catch(() => '');
      if (!active || run !== latest) return;
      const pending = getBlockPendingUpload({ url, attachmentId });
      if (pending) setFile({ status: 'pending', pending });
      else setFile(src ? { status: 'ready', src } : { status: 'gone' });
    };
    void resolve();
    const unsubscribe = subscribePendingUploads(() => void resolve());
    return () => {
      active = false;
      unsubscribe();
    };
  }, [editor, url, attachmentId]);

  return file;
}
