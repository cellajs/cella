import type { Attachment } from 'sdk';
import type { z } from 'zod';
import type { attachmentsRouteSearchParamsSchema } from '~/modules/attachment/search-params-schemas';

export type AttachmentsRouteSearchParams = z.infer<typeof attachmentsRouteSearchParamsSchema>;

/** An optimistic row must not be queued for cloud ops (presigned URLs, downloads). */
export const isPersisted = (attachment: Attachment): boolean => !('_optimistic' in attachment);
