// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import i18n from 'i18next';
import { appConfig } from 'shared';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { InlineLinkButton } from '~/modules/common/inline-link-button';
import { KeyedTrans } from '~/modules/common/keyed-trans';
import { lastTriggerRef } from '~/modules/common/overlay/trigger-focus';
import { UnsavedTitle } from '~/modules/common/unsaved-badge';
import { restrictionNote } from '~/modules/common/uploader/helpers/restriction-note';
import { useKeptFileCount } from '~/modules/common/uploader/kept-uploads-store';
import type { UppyEvents, UppyRequest } from '~/modules/common/uploader/use-uppy-upload';

export interface UploadOptions extends UppyRequest {
  onComplete: UppyEvents['onComplete'];
  link?: UppyEvents['link'];
  /** Without it the dialog is named "Upload" for screen readers only. */
  title?: string;
  /** Adds a link that deletes the image being changed to the description. */
  onDeleteImage?: () => void;
}

const uploaderId = 'uploader';

export const closeUploader = () => dialoger.getState().remove(uploaderId);

/** Offline, the dialog takes images alone, and audio and screen capture wait for cloud uploads. */
export async function openUploader(data: UploadOptions) {
  const isOnline = onlineManager.isOnline();
  const request: UppyRequest = {
    ...data,
    restrictions: isOnline ? data.restrictions : { ...data.restrictions, allowedFileTypes: appConfig.uploads.imageTypes },
    plugins: appConfig.has.uploads && isOnline ? data.plugins : data.plugins.filter((plugin) => plugin !== 'audio' && plugin !== 'screen-capture'),
  };

  // Keeps Uppy out of the main bundle
  const { Uploader } = await import('~/modules/common/uploader/uploader');
  const title = data.title ?? i18n.t('c:upload');
  const note = restrictionNote(i18n.t, request.restrictions);
  dialoger.getState().create(<Uploader request={request} events={{ onComplete: data.onComplete, link: data.link, onClose: closeUploader }} />, {
    id: uploaderId,
    triggerRef: lastTriggerRef,
    title: data.keepId ? <KeptTitle title={title} keepId={data.keepId} /> : title,
    titleHidden: !data.title,
    description: data.onDeleteImage ? (
      <>
        <span className="block">{note}</span>
        <KeyedTrans t={i18n.t} i18nKey="c:replace_image.text" components={{ delete_anchor: <InlineLinkButton onClick={data.onDeleteImage} /> }} />
      </>
    ) : (
      note
    ),
    className: 'upload-dialog-height flex flex-col sm:max-w-2xl',
    drawerOnMobile: false,
  });
}

/** The title, with the unsaved badge while a closed dialog keeps files. */
function KeptTitle({ title, keepId }: { title: string; keepId: string }) {
  return <UnsavedTitle title={title} unsaved={useKeptFileCount(keepId) > 0} />;
}
