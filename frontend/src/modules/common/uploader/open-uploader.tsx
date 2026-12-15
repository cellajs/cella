// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import i18n from 'i18next';
import { Trans } from 'react-i18next';
import { appConfig } from 'shared';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { InlineLinkButton } from '~/modules/common/inline-link-button';
import type { UppyEvents, UppyRequest } from '~/modules/common/uploader/use-uppy-upload';

export interface UploadData extends UppyRequest {
  onComplete: UppyEvents['onComplete'];
  /** Without it the dialog is named "Upload" for screen readers only. */
  title?: string;
  description?: string;
  /** Replaces the description with a link that deletes the image being changed. */
  onDeleteImage?: () => void;
}

const uploaderId = 'uploader';

export const closeUploader = () => dialoger.getState().remove(uploaderId);

/** Offline, the dialog takes images alone, and audio and screen capture wait for cloud uploads. */
export const openUploader = async (data: UploadData) => {
  const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const isOnline = onlineManager.isOnline();
  const request: UppyRequest = {
    ...data,
    restrictions: isOnline ? data.restrictions : { ...data.restrictions, allowedFileTypes: appConfig.uploads.imageTypes },
    plugins: appConfig.has.uploads && isOnline ? data.plugins : data.plugins.filter((plugin) => plugin !== 'audio' && plugin !== 'screen-capture'),
  };

  // Keeps Uppy out of the main bundle
  const { Uploader } = await import('~/modules/common/uploader/uploader');
  dialoger.getState().create(<Uploader request={request} events={{ onComplete: data.onComplete, onFailed: closeUploader }} />, {
    id: uploaderId,
    triggerRef: { current: trigger },
    title: data.title ?? i18n.t('c:upload'),
    titleHidden: !data.title,
    description: data.onDeleteImage ? (
      <Trans t={i18n.t} i18nKey="c:replace_image.text" components={{ delete_anchor: <InlineLinkButton onClick={data.onDeleteImage} /> }} />
    ) : (
      data.description
    ),
    className: 'sm:max-w-xl',
    drawerOnMobile: false,
  });
};
