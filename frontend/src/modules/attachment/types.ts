// review:unreviewed

import type { Attachment } from 'sdk';
import type { ChannelTypeBelowOrganization, EntityIdColumns } from 'shared';
import type { z } from 'zod';
import type { attachmentsSearchSchema } from '~/modules/attachment/search-params-schemas';

export type AttachmentsSearch = z.infer<typeof attachmentsSearchSchema>;

/** The id column of an attachment's home channel below the organization; the server derives the ancestors. */
export type AttachmentHomeIds = Partial<EntityIdColumns<ChannelTypeBelowOrganization, string | null>>;

/** An optimistic row must not be queued for cloud ops (presigned URLs, downloads). */
export const isPersisted = (attachment: Attachment): boolean => !('_optimistic' in attachment);
