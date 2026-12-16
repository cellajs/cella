// review:unreviewed

import { ImageUpIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { PlaceholderCover } from '~/modules/common/placeholder-cover';
import { openImageUpload } from '~/modules/common/uploader/open-image-upload';
import { Button } from '~/modules/ui/button';

/** What an editable cover does with an upload and a delete. */
export interface CoverEdit {
  onUpdate: (bannerUrl: string) => void;
  onDelete: () => void;
  /** Storage prefix of the upload; a user's cover has none. */
  organizationId?: string;
}

interface PageCoverProps {
  id: string;
  url: string | null;
  edit?: CoverEdit;
}

export function PageCover({ id, url, edit }: PageCoverProps) {
  const { t } = useTranslation();
  const isMobile = useBreakpointBelow('sm');
  // A fresh upload shows at once and holds until `url` moves off the value the upload replaced
  const [upload, setUpload] = useState<{ url: string; replaces: PageCoverProps['url'] } | null>(null);
  const coverUrl = upload && upload.replaces === url ? upload.url : url;

  const uploadLabel = t(coverUrl ? 'c:change_resource' : 'c:upload_resource', { resource: t('c:cover') });

  const openUploadDialog = (edit: CoverEdit) => {
    openImageUpload({
      templateId: 'banner',
      organizationId: edit.organizationId,
      title: uploadLabel,
      onUploaded: (bannerUrl) => {
        setUpload({ url: bannerUrl, replaces: url });
        edit.onUpdate(bannerUrl);
      },
      onDelete: coverUrl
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
      className="relative flex h-32 min-h-40 bg-cover bg-center data-[url=true]:h-[20vw] sm:min-w-52"
      style={coverUrl ? { backgroundImage: `url(${coverUrl})` } : {}}
    >
      {!coverUrl && <PlaceholderCover id={id} wide={!isMobile} />}
      {edit && appConfig.has.uploads && (
        <Button
          variant="glass"
          size="xs"
          className="bg-background/50 hover:bg-background/75 dark:bg-background/75 absolute top-4 right-4 backdrop-blur-xs max-sm:size-10"
          onClick={() => openUploadDialog(edit)}
        >
          <ImageUpIcon />
          <span className="max-sm:sr-only">{uploadLabel}</span>
        </Button>
      )}
    </div>
  );
}
