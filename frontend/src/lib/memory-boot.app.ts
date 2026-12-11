// review status:unreviewed

import type { MemoryBoot } from '~/lib/memory-boot';

/** This page load when it is the app's boot that keeps nothing on the device, such as a demo on sample answers; null for any other. */
export const appMemoryBoot = (): MemoryBoot | null => null;
