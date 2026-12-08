import type { Context } from 'hono';
import { appConfig } from 'shared';
import type { Env } from '#/core/context';

/**
 * The client's address: the `X-Forwarded-For` entry `appConfig.trustedProxyHops` places from the right, written by the
 * outermost appending proxy, or the socket's peer at 0. Entries further left are the client's own to choose.
 * @returns Null when the header holds fewer entries than the hops, or at 0 without a socket.
 */
export const getIp = (ctx: Context<Env>): string | null => {
  const hops = appConfig.trustedProxyHops;
  if (hops === 0) return ctx.env?.incoming?.socket.remoteAddress ?? null;
  const entries = (ctx.req.header('x-forwarded-for') ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return entries.at(-hops) ?? null;
};
