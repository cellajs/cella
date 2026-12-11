// review status:unreviewed

import { Trans, useTranslation } from 'react-i18next';
import { InlineLinkButton } from '~/modules/common/inline-link-button';
import { isImageTemplate } from '~/modules/common/uploader/helpers/uppy-helpers';
import { UploadPanel } from '~/modules/common/uploader/upload-panel';
import { uploader } from '~/modules/common/uploader/use-uploader';
import { useUppyUpload } from '~/modules/common/uploader/use-uppy-upload';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '~/modules/ui/dialog';

export function Uploader() {
  const { t } = useTranslation();

  const { upload, uploadData } = useUppyUpload();

  if (!upload || !uploadData) return null;

  return (
    <Dialog
      defaultOpen
      onOpenChange={(open) => {
        if (!open) uploader.getState().remove();
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className={uploadData.title ? 'h-6 min-w-0 truncate leading-6' : 'sr-only'}>{uploadData.title || t('c:upload')}</DialogTitle>
        </DialogHeader>
        {uploadData.onDeleteImage ? (
          <DialogDescription>
            <Trans t={t} i18nKey="c:replace_image.text" components={{ delete_anchor: <InlineLinkButton onClick={uploadData.onDeleteImage} /> }} />
          </DialogDescription>
        ) : (
          uploadData.description && <DialogDescription>{uploadData.description}</DialogDescription>
        )}
        <UploadPanel uppy={upload.uppy} plugins={upload.plugins} cropOnPick={isImageTemplate(uploadData.templateId)} />
      </DialogContent>
    </Dialog>
  );
}
