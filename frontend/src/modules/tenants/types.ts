// review:unreviewed

import type { z } from 'zod';
import type { tenantsSearchSchema } from '~/modules/tenants/search-params-schemas';

export type TenantsSearch = z.infer<typeof tenantsSearchSchema>;
