import i18n from 'i18next';
import { useRef } from 'react';
import type { MediaRefContext } from 'shared/documents/media-ref';
import { hasUntrustedMediaUrls } from 'shared/documents/validate-block-media-urls';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';
import { toaster } from '~/modules/common/toaster/toaster';

/** Warns once per run of media the grammar refuses, which renders nothing: a collaborative save drops its address, any other save is refused. A clean document re-arms the warning. */
export function useUntrustedMediaWarning(ctx: MediaRefContext, collaborative: boolean) {
  const hasWarnedRef = useRef(false);

  return (document: CustomBlockNoteEditor['document']) => {
    const hasUntrustedMedia = hasUntrustedMediaUrls(document, ctx);
    if (hasUntrustedMedia && !hasWarnedRef.current) {
      toaster.warning(i18n.t(collaborative ? 'error:untrusted_media_url_dropped' : 'error:untrusted_media_url'));
      hasWarnedRef.current = true;
    } else if (!hasUntrustedMedia) {
      hasWarnedRef.current = false;
    }
  };
}
