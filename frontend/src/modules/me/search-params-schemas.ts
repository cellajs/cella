// review status:unreviewed

import { z } from 'zod';
import { errorSearchSchema } from '~/modules/common/search-params-schemas';

/** `connect` names an institution's connection for the authentication card to offer; an SSO recovery link sets it. */
export const accountRouteSearchParamsSchema = errorSearchSchema.extend({ connect: z.uuid().optional().catch(undefined) });
