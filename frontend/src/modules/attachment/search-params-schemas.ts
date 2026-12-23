// review:unreviewed

import { zListAttachmentsQuery } from 'sdk/zod.gen';
import { attachmentKinds } from 'shared/file-kind';
import { z } from 'zod';
import { attachmentDialogParam, attachmentGroupParam } from '~/modules/attachment/dialog/params';
import { booleanSearchParam, csvSearchParam, listSearchDefaults, listSearchSchema } from '~/modules/common/search-params-schemas';

export const attachmentsSearchDefaults = listSearchDefaults(zListAttachmentsQuery);

/** The table's search state. The route adds the two params of the attachment dialog. */
export const attachmentsSearchSchema = listSearchSchema(zListAttachmentsQuery).extend({
  kinds: csvSearchParam(z.enum(attachmentKinds)),
  shared: booleanSearchParam,
});

export const attachmentsRouteSearchParamsSchema = attachmentsSearchSchema.extend({
  [attachmentDialogParam]: z.string().optional(),
  [attachmentGroupParam]: z.string().optional(),
});
