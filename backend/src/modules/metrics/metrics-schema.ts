// review:unreviewed

import { z } from '@hono/zod-openapi';
import { hierarchy, recordFromKeys } from 'shared';

/** Users and channel types: row-level security hides every product row from a count outside a tenant. */
export const publicCountTypes = ['user', ...hierarchy.channelTypes] as const;

export const publicCountsSchema = z.object(recordFromKeys(publicCountTypes, () => z.number()));
