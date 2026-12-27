// review:unreviewed

import { createMockPinoModule } from 'shared/testing/mock-pino';
import { vi } from 'vitest';

vi.doMock('../lib/pino', () => createMockPinoModule(() => vi.fn()));
