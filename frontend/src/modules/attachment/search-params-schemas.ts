// review:unreviewed

import { zListAttachmentsQuery } from 'sdk/zod.gen';
import { attachmentKinds } from 'shared/file-kind';
import { z } from 'zod';
import { booleanSearchParam, csvSearchParam, listSearchDefaults, listSearchSchema } from '~/modules/common/search-params-schemas';

export const attachmentsSearchDefaults = listSearchDefaults(zListAttachmentsQuery);

/** The table's search state. The route adds the two params of the attachment dialog. */
export const attachmentsSearchSchema = listSearchSchema(zListAttachmentsQuery).extend({
  kinds: csvSearchParam(z.enum(attachmentKinds)),
  shared: booleanSearchParam,
});

/** Search param with the open attachment's id; its presence opens the dialog. */
export const attachmentDialogParam = 'attachmentDialogId';

/** Search param with the upload group the dialog pages through. */
export const attachmentGroupParam = 'groupId';

export const attachmentsRouteSearchParamsSchema = attachmentsSearchSchema.extend({
  [attachmentDialogParam]: z.string().optional(),
  [attachmentGroupParam]: z.string().optional(),
});
