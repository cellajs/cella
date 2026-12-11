// review status:unreviewed

import { ImageUpIcon } from 'lucide-react';
import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { openImageUpload } from '~/modules/common/uploader/open-image-upload';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';
import { placeholderCoverClass } from '~/utils/placeholder-color-class';

/** What an editable cover does with an upload and a delete. */
export interface CoverEdit {
  onUpdate: (bannerUrl: string) => void;
  onDelete: () => void;
  /** Storage prefix of the upload; a user's cover has none. */
  organizationId?: string;
}

interface PageCoverProps {
  id: string;
  url?: string | null;
  edit?: CoverEdit;
}

function PageCoverBase({ id, url, edit }: PageCoverProps) {
  const { t } = useTranslation();
  // A fresh upload shows at once and holds until `url` moves off the value the upload replaced
  const [upload, setUpload] = useState<{ url: string; replaces: PageCoverProps['url'] } | null>(null);
  const coverUrl = upload && upload.replaces === url ? upload.url : url;

  const uploadLabel = t(coverUrl ? 'c:change_resource' : 'c:upload_resource', { resource: t('c:cover') });

  const openUploadDialog = () => {
    openImageUpload({
      templateId: 'banner',
      organizationId: edit?.organizationId,
      title: uploadLabel,
      onUploaded: (bannerUrl) => {
        setUpload({ url: bannerUrl, replaces: url });
        edit?.onUpdate(bannerUrl);
      },
      onDelete:
        coverUrl && edit
          ? () => {
              // Without this, a cover uploaded over no cover shows again once `url` is back to null
              setUpload(null);
              edit.onDelete();
            }
          : undefined,
    });
  };

  return (
    <div
      data-url={!!coverUrl}
      className={cn('relative flex h-32 min-h-40 bg-cover bg-center data-[url=true]:h-[20vw] sm:min-w-52', !coverUrl && placeholderCoverClass(id))}
      style={coverUrl ? { backgroundImage: `url(${coverUrl})` } : {}}
    >
      {edit && appConfig.has.uploads && (
        <Button
          variant="glass"
          size="xs"
          className="bg-background/50 hover:bg-background/75 dark:bg-background/75 absolute top-4 right-4 backdrop-blur-xs max-sm:size-10"
          onClick={openUploadDialog}
        >
          <ImageUpIcon />
          <span className="max-sm:sr-only">{uploadLabel}</span>
        </Button>
      )}
    </div>
  );
}

export const PageCover = memo(PageCoverBase);
