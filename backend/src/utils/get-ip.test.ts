// review status:unreviewed

import { appConfig } from 'shared';
import { describe, expect, it } from 'vitest';
import type { RequestContext } from '#/core/context';
import { getIp } from '#/utils/get-ip';

/** A Context stub holding only what `getIp` reads. */
const makeCtx = (headers: Record<string, string>, remoteAddress?: string): RequestContext =>
  ({
    req: { header: (name: string) => headers[name.toLowerCase()] },
    env: { incoming: { socket: { remoteAddress } } },
  }) as unknown as RequestContext;

// The client writes every entry left of those its proxies appended: `spoof` and `6.6.6.6` are the client's.
const cases: { hops: number; xff?: string; socket?: string; expected: string | null }[] = [
  { hops: 0, xff: 'spoof, 6.6.6.6', socket: '10.0.0.1', expected: '10.0.0.1' },
  { hops: 0, xff: 'spoof, 6.6.6.6', expected: null },
  { hops: 1, xff: 'spoof, 6.6.6.6, 9.9.9.9', socket: '10.0.0.1', expected: '9.9.9.9' },
  { hops: 1, xff: '1.1.1.1,  , 2.2.2.2 ', socket: '10.0.0.1', expected: '2.2.2.2' },
  { hops: 1, socket: '10.0.0.1', expected: null },
  { hops: 2, xff: 'spoof, 6.6.6.6, 9.9.9.9, 10.0.0.2', socket: '10.0.0.3', expected: '9.9.9.9' },
  { hops: 2, xff: '10.0.0.2', socket: '10.0.0.3', expected: null },
];

describe('getIp', () => {
  it.each(cases)('takes $expected behind $hops proxies from $xff', ({ hops, xff, socket, expected }) => {
    appConfig.trustedProxyHops = hops;
    expect(getIp(makeCtx(xff === undefined ? {} : { 'x-forwarded-for': xff }, socket))).toBe(expected);
  });

  it('does not trust X-Real-IP', () => {
    appConfig.trustedProxyHops = 1;
    expect(getIp(makeCtx({ 'x-real-ip': '7.7.7.7' }, '10.0.0.1'))).toBeNull();
  });
});
