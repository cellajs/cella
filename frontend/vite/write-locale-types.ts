// review:flipvanhaaren status:reviewed (2026-12-14, 8b6ff3c5)

import path from 'node:path';
import { writeLocaleTypes } from './locales-plugin.ts';

// The locale types are not in git: `postinstall` and `pnpm ts` run this before the frontend and backend typechecks.
await writeLocaleTypes(path.resolve(import.meta.dirname, '../../shared/locales'));
