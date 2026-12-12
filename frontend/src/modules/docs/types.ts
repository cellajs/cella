// review status:unreviewed

import type { z } from 'zod';
import type { operationSearchSchema } from '~/modules/docs/search-params-schemas';

export type OperationSearch = z.infer<typeof operationSearchSchema>;
