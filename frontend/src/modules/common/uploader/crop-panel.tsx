// review status:unreviewed

import '@uppy/react/css/image-editor.css';

import { useImageEditor } from '@uppy/react';
import { useTranslation } from 'react-i18next';
import type { CustomUppyFile } from '~/modules/common/uploader/types';
import { Button } from '~/modules/ui/button';

interface CropPanelProps {
  /** Read once: a new file object would restart the crop. */
  file: CustomUppyFile;
  /** An avatar or banner uploads once saved, and its cancel drops the picture. */
  uploadsOnSave: boolean;
  onCancel: () => void;
}

/** Crops at the aspect ratio of the editor's options; the panel's parent leaves once the editor saves. */
export function CropPanel({ file, uploadsOnSave, onCancel }: CropPanelProps) {
  const { t } = useTranslation();
  // Each call reads the plugin: a destructured getter would let the compiler keep its first result
  const editor = useImageEditor({ file });

  return (
    <div className="grid gap-4">
      {/* The cropper's stylesheet has no layer, so it outranks a utility without `!` */}
      <div className="bg-muted [&_.cropper-line]:bg-primary! [&_.cropper-point]:bg-primary! [&_.cropper-view-box]:outline-primary! h-[min(24rem,55vh)] w-full overflow-hidden rounded-md">
        <img {...editor.getImageProps()} alt={file.name} className="block max-w-full" />
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {/* Uppy's own labels are English: the visible text names these buttons */}
        <Button variant="ghost" {...editor.getCancelButtonProps({ onClick: onCancel })} aria-label={undefined}>
          {uploadsOnSave ? t('c:choose_another') : t('c:cancel')}
        </Button>
        <Button {...editor.getSaveButtonProps()} aria-label={undefined}>
          {uploadsOnSave ? t('c:upload_picture') : t('c:save_crop')}
        </Button>
      </div>
    </div>
  );
}
