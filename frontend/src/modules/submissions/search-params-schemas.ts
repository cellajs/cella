// review:unreviewed

import { zListSubmissionsQuery } from 'sdk/zod.gen';
import { listSearchDefaults, listSearchSchema } from '~/modules/common/search-params-schemas';

export const submissionsSearchDefaults = listSearchDefaults(zListSubmissionsQuery);

export const submissionsSearchSchema = listSearchSchema(zListSubmissionsQuery);

export const submissionsRouteSearchParamsSchema = submissionsSearchSchema;
