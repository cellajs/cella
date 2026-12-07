import { appConfig } from 'shared';
import { buildNotificationLink } from 'shared/notification-link';
import type { DbContext } from '#/core/context';
import { AppError } from '#/core/error';
import { homeChannelOf } from '#/db/utils/home-channel';
import type { LinkedChannel, LinkPreview } from '#/lib/module';
import type { AttachmentModel } from '#/modules/attachment/attachment-db';
import { findAttachmentHost, findLinkedAttachment } from '#/modules/attachment/attachment-queries';
import { findMovedEntityId } from '#/modules/numbering/numbering-queries';

const notFound = () => new AppError(404, 'not_found', 'warn', { entityType: 'attachment', willRedirect: true });

/** The `/n` link: signs a visitor in, then opens the file over its host on the host's channel page, else on its own. */
const openUrl = async (ctx: DbContext, attachment: AttachmentModel) => {
  const host = await findAttachmentHost(ctx, attachment);
  return buildNotificationLink(appConfig.frontendUrl, {
    tenantId: attachment.tenantId,
    organizationId: attachment.organizationId,
    ...(host?.home ?? homeChannelOf('attachment', attachment)),
    productType: 'attachment',
    subjectId: attachment.id,
    contextId: host?.id,
  });
};

/** Unfurl of `/{code}/a7`: every file unfurls as a plain private file. */
export async function getAttachmentPreviewOp(ctx: DbContext, channel: LinkedChannel, number: number): Promise<LinkPreview> {
  const found = await findLinkedAttachment(ctx, { channelId: channel.channelId, number });

  if (!found) {
    // Says no more than that the file moved: the channel it went to may be one the link's holder cannot see.
    const movedId = await findMovedEntityId(ctx, { channelId: channel.channelId, productType: 'attachment', number });
    const moved = movedId && (await findLinkedAttachment(ctx, { id: movedId }));
    if (!moved) throw notFound();
    return {
      title: 'File moved',
      ogTitle: 'File moved',
      description: 'This file moved elsewhere.',
      redirectUrl: await openUrl(ctx, moved),
      indexable: false,
    };
  }

  // Anyone holding one link can try every number of its channel: a file shows no name, kind, size, uploader or channel.
  return {
    title: 'Private file',
    ogTitle: 'Private file',
    description: 'Only people with access can open this file.',
    redirectUrl: await openUrl(ctx, found),
    image: '/static/link-previews/file.jpg',
    indexable: false,
  };
}
