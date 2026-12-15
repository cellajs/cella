// review:unreviewed

import { zListMembersQuery } from 'sdk/zod.gen';
import { listSearchDefaults, listSearchSchema } from '~/modules/common/search-params-schemas';
import { userSheetSearchSchema } from '~/modules/user/search-params-schemas';

export const membersSearchDefaults = listSearchDefaults(zListMembersQuery);

/** What the members table holds in state: the user sheet's param is the route's alone. */
export const membersSearchSchema = listSearchSchema(zListMembersQuery).extend({ role: zListMembersQuery.shape.role.catch(undefined) });

export const membersRouteSearchParamsSchema = membersSearchSchema.extend(userSheetSearchSchema.shape);
