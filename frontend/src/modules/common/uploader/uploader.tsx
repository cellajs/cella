// review:unreviewed

import { Spinner } from '~/modules/common/spinner';
import { isImageTemplate } from '~/modules/common/uploader/helpers/image-editor-options';
import { UploadPanel } from '~/modules/common/uploader/upload-panel';
import { type UppyEvents, type UppyRequest, useUppyUpload } from '~/modules/common/uploader/use-uppy-upload';

/** The body of both upload dialogs: a spinner until Uppy is ready, then the panel. */
export function Uploader({ request, events }: { request: UppyRequest; events: UppyEvents }) {
  const uppy = useUppyUpload(request, events);

  if (!uppy) {
    return (
      <div className="flex h-100 items-center justify-center">
        <Spinner noDelay />
      </div>
    );
  }
  return <UploadPanel uppy={uppy} plugins={request.plugins} cropOnPick={isImageTemplate(request.templateId)} />;
}
