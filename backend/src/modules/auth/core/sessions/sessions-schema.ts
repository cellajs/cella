// review status:unreviewed

import { createSelectSchema } from '#/db/utils/drizzle-schema';
import { sessionsTable } from '#/modules/auth/core/sessions/sessions-db';

/** A session row as a response carries it: secrets and `revokedBy` omitted. */
export const sessionBaseSchema = createSelectSchema(sessionsTable).omit({ revokedBy: true });
