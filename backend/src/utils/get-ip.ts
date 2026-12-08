import type { Context } from 'hono';
import { appConfig } from 'shared';
import type { Env } from '#/core/context';

/**
 * The client's address: the `X-Forwarded-For` entry `hops` places from the right, which the outermost of that many
 * appending proxies wrote, or the socket's peer at 0. Entries further left are the client's own to choose.
 * @param hops - The trusted proxies in front of the API, `appConfig.trustedProxyHops` by default.
 * @returns Null when the header holds fewer entries than `hops`, or at 0 without a socket.
 */
export const getIp = (ctx: Context<Env>, hops = appConfig.trustedProxyHops): string | null => {
  if (hops === 0) return ctx.env?.incoming?.socket.remoteAddress ?? null;
  const entries = (ctx.req.header('x-forwarded-for') ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return entries.at(-hops) ?? null;
};
