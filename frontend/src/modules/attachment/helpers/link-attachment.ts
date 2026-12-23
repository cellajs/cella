// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import type { Attachment } from 'sdk';
import { zAttachment } from 'sdk/zod.gen';
import { isLinkCardUrl, linkHostname } from 'shared/documents/validate-block-media-urls';
import { linkContentType } from 'shared/file-kind';
import { uploadStorage } from 'shared/upload-visibility';
import { resolveLinkCardOptions } from '~/modules/attachment/query';
import type { AttachmentHomeIds } from '~/modules/attachment/types';
import { queryClient } from '~/query/query-client';
import type { QueryOrgContext } from '~/query/types';
import { createOptimisticRow } from '~/query/writes/create-optimistic';

/** A link attachment, whose row holds a card and no file. */
export type LinkAttachment = Attachment & { linkCard: NonNullable<Attachment['linkCard']> };

export const isLinkAttachment = (attachment: Attachment): attachment is LinkAttachment => attachment.linkCard !== null;

/**
 * Reads the page at `url` into a link attachment no request has created yet, at the address the API chose for its card.
 * Its `name` is the page's title, empty when the page gave none worth showing: the Link tab then asks for one.
 * @returns null when the address is no page the API reads: a file, a page that fails, or anything but https. Offline too: the read would wait for the connection.
 */
export const readLinkAttachment = async (
  url: string,
  { tenantId, organizationId, homeIds }: QueryOrgContext & { homeIds?: AttachmentHomeIds },
): Promise<LinkAttachment | null> => {
  if (!onlineManager.isOnline() || !isLinkCardUrl(url) || new URL(url).protocol !== 'https:') return null;
  const resolve = queryClient.getMutationCache().build(queryClient, resolveLinkCardOptions);
  const response = await resolve.execute({ path: { tenantId, organizationId }, body: { url } }).catch(() => null);
  if (!response) return null;

  const row = createOptimisticRow(zAttachment, {
    name: response.title,
    filename: linkHostname(response.card.url),
    contentType: linkContentType,
    size: 0,
    keys: {},
    ...uploadStorage('attachment'),
    organizationId,
    ...homeIds,
  });
  return { ...row, linkCard: response.card };
};
