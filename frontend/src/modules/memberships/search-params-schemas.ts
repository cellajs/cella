// review status:unreviewed

import { zListMembersQuery } from 'sdk/zod.gen';
import { listSearchDefaults, listSearchSchema, userSheetSearchSchema } from '~/modules/common/search-params-schemas';

export const membersSearchDefaults = listSearchDefaults(zListMembersQuery);

/** What the members table holds in state: the user sheet's param is the route's alone. */
export const membersSearchSchema = listSearchSchema(zListMembersQuery).extend({ role: zListMembersQuery.shape.role.catch(undefined) });

export const membersRouteSearchParamsSchema = membersSearchSchema.extend(userSheetSearchSchema.shape);
