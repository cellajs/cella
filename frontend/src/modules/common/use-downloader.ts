// review:reviewed by:flipvanhaaren (2026-12-12, 0d0b0fda)

import i18n from 'i18next';
import { useState } from 'react';
import { toaster } from '~/modules/common/toaster/toaster';
import { downloadFile } from '~/utils/download-file';

export function useDownloader() {
  const [isInProgress, setIsInProgress] = useState(false);

  const download = async (url: string | Promise<string>, filename?: string) => {
    if (isInProgress) return;
    setIsInProgress(true);
    const resolved = await Promise.resolve(url).catch(() => null);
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
