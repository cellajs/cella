import i18n from 'i18next';
import { useState } from 'react';
import { downloadUrl } from '~/lib/export';
import { toaster } from '~/modules/common/toaster/toaster';

/** Saves a URL as a file. No URL or a failed fetch shows an error toast. */
export function useDownloader() {
  const [isInProgress, setIsInProgress] = useState(false);

  const download = async (url: string | Promise<string>, filename?: string) => {
    if (isInProgress) return;
    setIsInProgress(true);
    const resolved = await url;
    if (!resolved || !(await downloadUrl(resolved, filename))) toaster.error(i18n.t('error:download_failed'));
    setIsInProgress(false);
  };

  return { download, isInProgress };
}
