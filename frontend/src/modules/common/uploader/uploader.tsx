// review:unreviewed

import { imageAspectRatioOf } from '~/modules/common/uploader/helpers/image-templates';
import { PendingUploadPanel, UploadPanel } from '~/modules/common/uploader/upload-panel';
import { type UppyEvents, type UppyRequest, useUppyUpload } from '~/modules/common/uploader/use-uppy-upload';

/** The body of both upload dialogs: the panel, whose controls wait until Uppy is ready. */
export function Uploader({ request, events }: { request: UppyRequest; events: UppyEvents }) {
  const ready = useUppyUpload(request, events);

  if (!ready) return <PendingUploadPanel plugins={request.plugins} />;
  return (
    <UploadPanel
      uppy={ready.uppy}
      plugins={ready.plugins}
      cropAspectRatio={imageAspectRatioOf(request.templateId)}
      link={events.link}
      onClose={events.onClose}
    />
  );
}
