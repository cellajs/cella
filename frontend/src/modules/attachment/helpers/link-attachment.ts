// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import type { Attachment } from 'sdk';
import { zAttachment } from 'sdk/zod.gen';
import { isLinkCardUrl } from 'shared/documents/validate-block-media-urls';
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

/** Never the page's own name for its site, which may claim any site. */
export const linkHostname = (url: string) => new URL(url).hostname.replace(/^www\./, '');

/** A column's limit of `name`, which holds the page's title. */
const nameMaxLength = 255;

/**
 * Reads the page at `url` into a link attachment no request has created yet; it keeps `url` as typed, wherever its redirects end.
 * @returns null when the address is no page the API reads: a file, a page that refuses, or anything but https. Offline too: the read would wait for the connection.
 */
export const readLinkAttachment = async (
  url: string,
  { tenantId, organizationId, homeIds }: QueryOrgContext & { homeIds?: AttachmentHomeIds },
): Promise<LinkAttachment | null> => {
  if (!onlineManager.isOnline() || !isLinkCardUrl(url) || new URL(url).protocol !== 'https:') return null;
  const resolve = queryClient.getMutationCache().build(queryClient, resolveLinkCardOptions);
  const card = await resolve.execute({ path: { tenantId, organizationId }, body: { url } }).catch(() => null);
  if (!card) return null;

  const hostname = linkHostname(url);
  const linkCard: LinkAttachment['linkCard'] = {
    url,
    description: card.description,
    publisher: card.publisher,
    type: card.type,
    image: card.image?.url ?? null,
    icon: card.icon?.url ?? null,
    width: card.image?.width ?? 0,
    height: card.image?.height ?? 0,
    fetchedAt: card.fetchedAt,
    playerUrl: card.playerUrl,
  };
  const row = createOptimisticRow(zAttachment, {
    name: (card.title || hostname).slice(0, nameMaxLength),
    filename: hostname,
    contentType: linkContentType,
    size: 0,
    keys: {},
    ...uploadStorage('attachment'),
    organizationId,
    ...homeIds,
  });
  return { ...row, linkCard };
};
