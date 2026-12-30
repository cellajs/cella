// review:unreviewed

import type { z } from 'zod';
import type { submissionsSearchSchema } from '~/modules/submissions/search-params-schemas';

export type SubmissionsSearch = z.infer<typeof submissionsSearchSchema>;
