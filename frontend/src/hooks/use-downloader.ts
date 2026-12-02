import i18n from 'i18next';
import { useState } from 'react';
import { downloadFile } from '~/lib/export';
import { toaster } from '~/modules/common/toaster/toaster';

/** Saves a URL as a file, named `file` when unnamed. No URL or a failed fetch shows an error toast. */
export function useDownloader() {
  const [isInProgress, setIsInProgress] = useState(false);

  const download = async (url: string | Promise<string>, filename?: string) => {
    if (isInProgress) return;
    setIsInProgress(true);
    const resolved = await url;
    const blob = resolved
      ? await fetch(resolved)
          .then((response) => (response.ok ? response.blob() : null))
          .catch(() => null)
      : null;
    if (blob) downloadFile(filename || 'file', blob);
    else toaster.error(i18n.t('error:download_failed'));
    setIsInProgress(false);
  };

  return { download, isInProgress };
}
