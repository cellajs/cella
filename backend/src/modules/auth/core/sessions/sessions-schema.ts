// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { createSelectSchema } from '#/db/utils/drizzle-schema';
import { sessionsTable } from '#/modules/auth/core/sessions/sessions-db';

/** A session row as a response carries it: how the server judges the session stays with the server. */
export const sessionBaseSchema = createSelectSchema(sessionsTable).omit({ connectionId: true, ipAsn: true, steppedUpAt: true, steppedUpVia: true });

export type ServedSession = z.infer<typeof sessionBaseSchema>;
