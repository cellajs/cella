// review:unreviewed

import i18n from 'i18next';
import { appConfig } from 'shared';
import { readLinkAttachment } from '~/modules/attachment/helpers/link-attachment';
import { parseUploadedAttachments } from '~/modules/attachment/helpers/parse-uploaded';
import { useAttachmentCreateMutation } from '~/modules/attachment/query';
import type { AttachmentHomeIds } from '~/modules/attachment/types';
import { toaster } from '~/modules/common/toaster/toaster';
import { useKeptFileCount } from '~/modules/common/uploader/kept-uploads-store';
import { closeUploader, openUploader } from '~/modules/common/uploader/open-uploader';
import type { UploadResults } from '~/modules/common/uploader/types';
import { channelOrganizationId } from '~/modules/entities/channel-organization-id';
import type { EnrichedChannel } from '~/modules/entities/types';

/** Uploads into `channel`: a channel below the organization homes the uploads on itself. */
export const useAttachmentsUploadDialog = (channel: EnrichedChannel) => {
  const organizationId = channelOrganizationId(channel);
  const homeIds: AttachmentHomeIds | undefined =
    channel.entityType === 'organization' ? undefined : { [appConfig.entityIdColumnKeys[channel.entityType]]: channel.id };
  const createAttachments = useAttachmentCreateMutation(channel.tenantId, organizationId);
  const keepId = `attachments-${channel.id}`;
  const keptCount = useKeptFileCount(keepId);

  const open = () => {
    const onComplete = async (result: UploadResults<'attachment'>) => {
      const attachments = parseUploadedAttachments(result, organizationId, homeIds);

      // Close the uploader either way; the optimistic row is what the user watches from here.
      closeUploader();

      if (attachments.length === 0) {
        toaster.error(i18n.t('error:create_resource', { resource: i18n.t('c:attachment') }));
        return;
      }

      // The mutation replays offline: a direct request could leave uploaded bytes without a row.
      createAttachments.mutate(attachments);
    };

    // A web page becomes a link row at once, with no upload; the dialog closes when nothing else waits in its queue.
    const onLink = async (url: string, alone: boolean) => {
      const attachment = await readLinkAttachment(url, { tenantId: channel.tenantId, organizationId, homeIds });
      if (!attachment) return false;
      createAttachments.mutate([attachment]);
      if (alone) closeUploader();
      else toaster.success(i18n.t('c:link_added'));
      return true;
    };

    const resource = i18n.t('c:attachment_other');
    void openUploader({
      organizationId,
      templateId: 'attachment',
      restrictions: { maxNumberOfFiles: appConfig.uploads.maxFilesPerUpload, allowedFileTypes: appConfig.uploads.attachmentTypes },
      plugins: ['webcam', 'image-editor', 'screen-capture', 'audio', 'url'],
      onComplete,
      onLink: appConfig.has.linkCards ? onLink : undefined,
      title: i18n.t('c:upload_resource', { resource }),
      keepId,
    });
  };

  return { open, keptCount };
};
