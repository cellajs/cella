// review status:unreviewed

import type { Attachment } from 'sdk';
import type { ChannelEntityType, EntityIdColumns } from 'shared';
import type { z } from 'zod';
import type { attachmentsRouteSearchParamsSchema } from '~/modules/attachment/search-params-schemas';

export type AttachmentsRouteSearchParams = z.infer<typeof attachmentsRouteSearchParamsSchema>;

/** The id column of an attachment's home channel below the organization; the server derives the ancestors. */
export type AttachmentPlacement = Partial<EntityIdColumns<Exclude<ChannelEntityType, 'organization'>, string | null>>;

/** An optimistic row must not be queued for cloud ops (presigned URLs, downloads). */
export const isPersisted = (attachment: Attachment): boolean => !('_optimistic' in attachment);
