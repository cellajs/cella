import { createHash, timingSafeEqual } from 'node:crypto';

/** Constant-time equality whose timing reveals neither a matching prefix nor the expected secret's length. */
export function safeEqual(a: string, b: string): boolean {
  const left = createHash('sha256').update(a, 'utf8').digest();
  const right = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(left, right);
}
