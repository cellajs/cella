// review:unreviewed

import { createMockPinoModule } from 'shared/testing/mock-pino';
import { vi } from 'vitest';

// Keeps env.ts from being parsed at import time.
vi.doMock('../lib/pino', () => createMockPinoModule(() => vi.fn()));
