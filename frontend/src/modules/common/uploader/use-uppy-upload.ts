// review:unreviewed

import { useEffect, useEffectEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UploadTemplateId } from 'shared';
import { toaster } from '~/modules/common/toaster/toaster';
import { createUppy, registerUppyPlugins } from '~/modules/common/uploader/helpers/uppy-helpers';
import {
  type CustomUppy,
  type CustomUppyFile,
  type Plugins,
  type UploadRestrictions,
  type UploadResults,
  uploadResultsOf,
} from '~/modules/common/uploader/types';

export interface UppyRequest {
  templateId: UploadTemplateId;
  /** Absent for a personal or system upload. */
  organizationId?: string;
  restrictions: UploadRestrictions;
  plugins: Plugins;
}

export interface UppyEvents {
  onFileAdded?: (file: CustomUppyFile) => void;
  onComplete: (results: UploadResults<UploadTemplateId>) => void | Promise<void>;
  /** Called after the toast when Uppy cannot start. */
  onFailed: () => void;
}

/** Uppy for `request`, null until it is ready; a new request object rebuilds it. */
export function useUppyUpload(request: UppyRequest, events: UppyEvents) {
  const { t } = useTranslation();
  const [uppy, setUppy] = useState<CustomUppy | null>(null);

  const fileAdded = useEffectEvent((file: CustomUppyFile) => events.onFileAdded?.(file));
  const complete = useEffectEvent((results: UploadResults<UploadTemplateId>) => {
    // Inside the chain, so a handler that throws at once also reaches the toast
    Promise.resolve()
      .then(() => events.onComplete(results))
      .catch((error) => {
        console.error('onComplete handler failed:', error);
        toaster.error(t('c:upload_failed'));
      });
  });
  const failed = useEffectEvent((error: unknown) => {
    console.error('Failed to initialize upload:', error);
    toaster.error(t('c:upload_failed'));
    events.onFailed();
  });

  useEffect(() => {
    let isMounted = true;
    let localUppy: CustomUppy | null = null;
    const { templateId, organizationId, restrictions, plugins } = request;

    createUppy(restrictions, { templateId, organizationId })
      .then((created) => {
        localUppy = created;
        created
          .on('error', (error) => console.error('Upload error:', error))
          .on('file-added', (file) => fileAdded(file))
          .on('transloadit:complete', (assembly) => {
            // A failed assembly reports through the error event
            if (!assembly.error) complete(uploadResultsOf(assembly));
          });

        registerUppyPlugins(created, plugins, templateId);

        if (isMounted) setUppy(created);
        else created.destroy();
      })
      .catch((error) => {
        if (isMounted) failed(error);
      });

    return () => {
      isMounted = false;
      setUppy(null);
      localUppy?.destroy();
    };
  }, [request]);

  return uppy;
}
