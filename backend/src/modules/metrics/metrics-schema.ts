// review status:unreviewed

import { z } from '@hono/zod-openapi';
import { appConfig, recordFromKeys } from 'shared';

/** Users and channel types: row-level security hides every product row from a count outside a tenant. */
export const publicCountTypes = ['user', ...appConfig.channelEntityTypes] as const;

export const publicCountsSchema = z.object(recordFromKeys(publicCountTypes, () => z.number()));
