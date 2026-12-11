// review status:unreviewed

import { hash, timingSafeEqual } from 'node:crypto';

/** Constant-time equality whose timing reveals neither a matching prefix nor the expected secret's length. */
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(hash('sha256', a, 'buffer'), hash('sha256', b, 'buffer'));
}
