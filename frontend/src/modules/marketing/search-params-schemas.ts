// review:unreviewed

import { fileKindNames } from 'shared/file-kind';
import { z } from 'zod';

export const thumbnailSearchSchema = z.object({ file: z.enum(fileKindNames).optional() });
