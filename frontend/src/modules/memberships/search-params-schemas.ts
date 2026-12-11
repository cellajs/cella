// review status:unreviewed

import { zListMembersQuery } from 'sdk/zod.gen';
import { listSearchDefaults, listSearchSchema, userSheetSearchSchema } from '~/modules/common/search-params-schemas';

export const membersSearchDefaults = listSearchDefaults(zListMembersQuery);

export const membersRouteSearchParamsSchema = listSearchSchema(zListMembersQuery).extend({
  role: zListMembersQuery.shape.role.catch(undefined),
  ...userSheetSearchSchema.shape,
});
