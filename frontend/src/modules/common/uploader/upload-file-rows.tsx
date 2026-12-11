// review status:unreviewed

import { CropIcon, XIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatBytes } from 'shared/utils/format-bytes';
import { getFileKind } from '~/modules/attachment/file-placeholder';
import type { CustomUppy, CustomUppyFile } from '~/modules/common/uploader/types';
import { Button } from '~/modules/ui/button';
import { Progress } from '~/modules/ui/progress';

interface UploadFileRowsProps {
  uppy: CustomUppy;
  files: CustomUppyFile[];
  /** While files upload, rows show progress and take no edits. */
  isUploading: boolean;
  /** Absent where the upload offers no crop. */
  onCrop?: (file: CustomUppyFile) => void;
}

export function UploadFileRows({ uppy, files, isUploading, onCrop }: UploadFileRowsProps) {
  const { t } = useTranslation();
  const editor = uppy.getPlugin('ImageEditor');

  return (
    <ul className="grid max-h-80 gap-2 overflow-y-auto">
      {files.map((file) => {
        const { icon: Icon, label } = getFileKind(file.type, file.name);
        const { progress } = file;
        // A file waits for its assembly before its bytes move, and for the encoding after: neither reports a share
        const percent = progress.uploadStarted != null && !progress.postprocess ? (progress.percentage ?? null) : null;

        return (
          <li key={file.id} className="flex items-center gap-3 rounded-md border p-2">
            <div className="bg-muted flex size-10 shrink-0 items-center justify-center overflow-hidden rounded">
              {file.preview ? (
                <img src={file.preview} alt="" className="size-full object-cover" />
              ) : (
                <Icon className="text-muted-foreground size-5" />
              )}
            </div>
            <div className="grid min-w-0 flex-1 gap-1">
              <p className="text-foreground truncate text-sm">{file.name}</p>
              {isUploading ? (
                <Progress className="h-1.5" aria-label={file.name} value={percent} />
              ) : (
                <p className={file.error ? 'text-destructive text-xs' : 'text-muted-foreground text-xs'}>
                  {file.error ?? `${formatBytes(file.size ?? 0)} · ${t(label)}`}
                </p>
              )}
            </div>
            {!isUploading && (
              <div className="flex shrink-0">
                {onCrop && editor?.canEditFile(file) && (
                  <Button variant="ghost" size="icon-sm" aria-label={t('c:crop')} onClick={() => onCrop(file)}>
                    <CropIcon className="size-4" />
                  </Button>
                )}
                <Button variant="ghost" size="icon-sm" aria-label={t('c:remove')} onClick={() => uppy.removeFile(file.id)}>
                  <XIcon className="size-4" />
                </Button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
