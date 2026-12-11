// review status:unreviewed

import { appConfig } from 'shared';
import type { RequestContext } from '#/core/context';

/**
 * The client's address: the `X-Forwarded-For` entry `trustedProxyHops` from the right, or the socket's peer at 0 hops.
 * Entries further left are the client's own to choose.
 * @returns Null when the header holds fewer entries than the hops, or at 0 without a socket.
 */
export const getIp = (ctx: RequestContext): string | null => {
  const hops = appConfig.trustedProxyHops;
  if (hops === 0) return ctx.env?.incoming?.socket.remoteAddress ?? null;
  const entries = (ctx.req.header('x-forwarded-for') ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return entries.at(-hops) ?? null;
};
