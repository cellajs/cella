import i18n from 'i18next';
import { appConfig } from 'shared';
import { maxFilesPerUpload as maxNumberOfFiles } from 'shared/upload-visibility';
import { parseUploadedAttachments } from '~/modules/attachment/helpers/parse-uploaded';
import { useAttachmentCreateMutation } from '~/modules/attachment/query';
import type { AttachmentPlacement } from '~/modules/attachment/types';
import { toaster } from '~/modules/common/toaster/toaster';
import type { UploadResults } from '~/modules/common/uploader/types';
import { uploader } from '~/modules/common/uploader/use-uploader';
import { channelOrganizationId } from '~/modules/entities/channel-organization-id';
import type { EnrichedChannel } from '~/modules/entities/types';

const maxTotalFileSize = maxNumberOfFiles * appConfig.uppy.defaultRestrictions.maxFileSize;

/** Uploads into `channel`: a channel below the organization homes the uploads on itself. */
export const useAttachmentsUploadDialog = (channel: EnrichedChannel) => {
  const organizationId = channelOrganizationId(channel);
  const placement: AttachmentPlacement | undefined =
    channel.entityType === 'organization' ? undefined : { [appConfig.entityIdColumnKeys[channel.entityType]]: channel.id };
  const createAttachments = useAttachmentCreateMutation(channel.tenantId, organizationId);

  const open = () => {
    const onComplete = async (result: UploadResults<'attachment'>) => {
      const attachments = parseUploadedAttachments(result, organizationId, placement);

      // Close the uploader either way; the optimistic row is what the user watches from here.
      uploader.getState().remove();

      if (attachments.length === 0) {
        toaster.error(i18n.t('error:create_resource', { resource: i18n.t('c:attachment') }));
        return;
      }

      // The mutation replays offline: a direct request could leave uploaded bytes without a row.
      createAttachments.mutate(attachments);
    };

    const resource = i18n.t('c:attachment_other');
    uploader.getState().create({
      organizationId,
      templateId: 'attachment',
      restrictions: { maxNumberOfFiles, maxTotalFileSize, allowedFileTypes: ['*/*'] },
      plugins: ['webcam', 'image-editor', 'screen-capture', 'audio', 'url'],
      onComplete,
      title: i18n.t('c:upload_resource', { resource }),
      description: i18n.t('c:upload_multiple.text', { resource, count: maxNumberOfFiles }),
    });
  };

  return { open };
};
