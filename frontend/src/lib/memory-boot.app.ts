// review:reviewed by:flipvanhaaren (2026-12-16, 6cf60f5b)

import type { MemoryBoot } from '~/lib/memory-boot';

/** This page load when it is the app's boot that keeps nothing on the device, such as a demo on sample answers; null for any other. */
export const appMemoryBoot = (): MemoryBoot | null => null;
