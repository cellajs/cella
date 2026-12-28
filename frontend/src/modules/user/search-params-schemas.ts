// review:unreviewed

import { zListUsersQuery } from 'sdk/zod.gen';
import { z } from 'zod';
import { booleanSearchParam, listSearchDefaults, listSearchSchema } from '~/modules/common/search-params-schemas';

/** Opens the user sheet; a page that lists people declares it: the sheet reads the route's search. */
export const userSheetSearchSchema = z.object({ userSheetId: z.string().optional() });

export const usersSearchDefaults = listSearchDefaults(zListUsersQuery);

/** The users table's search state, without the user sheet's param the route adds. */
export const usersSearchSchema = listSearchSchema(zListUsersQuery).extend({
  role: zListUsersQuery.shape.role.catch(undefined),
  includeAnonymous: booleanSearchParam,
});

export const usersRouteSearchParamsSchema = usersSearchSchema.extend(userSheetSearchSchema.shape);
