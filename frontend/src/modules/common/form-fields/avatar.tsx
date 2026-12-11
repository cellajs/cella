// review status:unreviewed

import { TrashIcon, UploadIcon } from 'lucide-react';
import type { Control, FieldValues, Path } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { appConfig, type EntityType } from 'shared';
import { type AvatarEntity, EntityAvatar } from '~/modules/common/entity-avatar';
import { openImageUpload } from '~/modules/common/uploader/open-image-upload';
import { Button } from '~/modules/ui/button';
import { FormField, FormItem, FormLabel } from '~/modules/ui/field';

interface AvatarFormFieldProps<TFieldValues extends FieldValues> {
  control: Control<TFieldValues>;
  /** The field that holds the image URL, null without an image. */
  name: Path<TFieldValues>;
  entity: AvatarEntity & { entityType: EntityType };
  /** Stores a logo under the organization's prefix, removed with the organization. Absent for a profile picture. */
  organizationId?: string;
}

/** A profile picture for a user, a logo for any other entity. */
export function AvatarFormField<TFieldValues extends FieldValues>({ control, name, entity, organizationId }: AvatarFormFieldProps<TFieldValues>) {
  const { t } = useTranslation();
  const label = entity.entityType === 'user' ? t('c:profile_picture') : t('c:resource_logo', { resource: t(entity.entityType) });

  return (
    <FormField
      control={control}
      name={name}
      render={({ field: { value, onChange } }) => {
        const url = typeof value === 'string' ? value : null;
        const openUploadDialog = () =>
          openImageUpload({ templateId: 'thumbnail', organizationId, title: t('c:upload_resource', { resource: label }), onUploaded: onChange });

        return (
          <FormItem>
            <FormLabel>{label}</FormLabel>
            <div className="flex gap-4">
              <EntityAvatar className="size-16" entity={{ ...entity, thumbnailUrl: url }} />

              <div className="flex flex-col gap-2">
                {appConfig.has.uploads ? (
                  <p className="text-xs sm:text-sm">{t('c:upload_img_max_10mb.text')}</p>
                ) : (
                  appConfig.mode === 'development' && <p className="text-muted-foreground text-xs sm:text-sm">{t('c:restrict_image_upload')}</p>
                )}
                <div className="flex items-center gap-2">
                  {appConfig.has.uploads && (
                    <Button variant="secondary" type="button" size="sm" onClick={openUploadDialog}>
                      <UploadIcon />
                      <span>{t('c:upload')}</span>
                    </Button>
                  )}

                  {url && (
                    <Button variant="secondary" onClick={() => onChange(null)} size="sm" aria-label={t('c:remove')}>
                      <TrashIcon />
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </FormItem>
        );
      }}
    />
  );
}
