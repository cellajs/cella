// review:unreviewed

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAnnotator } from '~/modules/common/annotator/annotator-controls';
import { toaster } from '~/modules/common/toaster/toaster';
import { keepEditedPicture } from '~/modules/common/uploader/queued-picture-edit';
import type { CustomUppy } from '~/modules/common/uploader/types';
import { Button } from '~/modules/ui/button';

interface CropPanelProps {
  uppy: CustomUppy;
  fileId: string;
  /** The picked picture. Read once: another blob would restart the crop. */
  picture: Blob;
  /** Width over height the crop holds. */
  aspectRatio: number;
  /** Drops the picture: another one can be picked. */
  onCancel: () => void;
  /** Called once the queue holds the cropped picture. */
  onSaved: () => void;
}

/** Crops an avatar or a banner to its aspect ratio before it uploads: the frame moves and takes another size, and holds its shape. */
export function CropPanel({ uppy, fileId, picture, aspectRatio, onCancel, onSaved }: CropPanelProps) {
  const { t } = useTranslation();
  const { containerRef, annotator } = useAnnotator(picture, { tool: 'crop', cropAspectRatio: aspectRatio });
  const [saving, setSaving] = useState(false);

  const save = () => {
    if (!annotator) return;
    setSaving(true);
    void annotator
      .save()
      .then((edited) => {
        keepEditedPicture(uppy, fileId, edited);
        onSaved();
      })
      .catch((error) => {
        console.error('Failed to crop the picture:', error);
        toaster.error(t('c:file_not_loaded'));
        setSaving(false);
      });
  };

  return (
    <div className="flex flex-auto flex-col gap-4 contain-inline-size">
      <div ref={containerRef} className="bg-muted h-[min(24rem,55vh)] w-full overflow-hidden rounded-md" />
      <div className="pinned-actions flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="ghost" disabled={saving} onClick={onCancel}>
          {t('c:choose_another')}
        </Button>
        <Button loading={saving} disabled={!annotator} onClick={save}>
          {t('c:upload_resource', { resource: t('c:image') })}
        </Button>
      </div>
    </div>
  );
}
