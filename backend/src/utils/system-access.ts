// review status:unreviewed

import type { RequestContext } from '#/core/context';
import { env } from '#/env';
import { getIp } from '#/utils/get-ip';

/** `SYSTEM_ADMIN_IP_ALLOWLIST` as a list: 'off' allows no address, '*' every address, else comma-separated IPs. */
const systemAdminAllowList = (): string[] => (env.SYSTEM_ADMIN_IP_ALLOWLIST === 'off' ? [] : env.SYSTEM_ADMIN_IP_ALLOWLIST.split(','));

/** Whether the request's address is on the system admin allow-list. */
export const isSystemAccessAllowed = (ctx: RequestContext): boolean => {
  const allowList = systemAdminAllowList();
  if (allowList.includes('*')) return true;
  const ip = getIp(ctx);
  return !!ip && allowList.includes(ip);
};
