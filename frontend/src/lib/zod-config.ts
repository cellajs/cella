// review:reviewed by:flipvanhaaren (2026-12-16, 130df5dd)

import { z } from 'zod';

// The CSP forbids eval: zod's `new Function` probe throws, and the browser reports the caught throw as a CSP violation.
z.config({ jitless: true });
