// review:unreviewed

import type { z } from 'zod';
import type { submissionsRouteSearchParamsSchema } from '~/modules/submissions/search-params-schemas';

export type SubmissionsRouteSearchParams = z.infer<typeof submissionsRouteSearchParamsSchema>;
