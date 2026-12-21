// review:reviewed by:flipvanhaaren (2026-12-16, 6cf60f5b)

import type { MemoryBoot } from '~/lib/memory-boot';

/** Returns an in-memory boot configuration (e.g., for an offline demo with mock responses), or null for normal boots. */
export const appMemoryBoot = (): MemoryBoot | null => null;
