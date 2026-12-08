import { scrubUrl } from 'shared/telemetry/scrub-url';
import { AppError } from '#/core/error';
import { xMiddleware } from '#/core/x-middleware';
import { sendSecurityInboxEmail, stepUpRequired } from '#/modules/auth/core';
import { getIp } from '#/utils/get-ip';

/**
 * Only users holding the 'admin' system role proceed: `isSystemAdmin`, which `userGuard` sets only from an address on
 * `SYSTEM_ADMIN_IP_ALLOWLIST` and with a second factor. A session whose role `userGuard` withheld is asked to step up.
 * Anyone else is refused and logged every time, and raises a security notification at most once an hour.
 */
export const sysAdminGuard = xMiddleware(
  {
    functionName: 'sysAdminGuard',
    type: 'x-guard',
    errors: [403],
    requires: ['session'],
    name: 'System admin',
    description:
      'Requires the system admin role, a request from an allowed IP address and an account with a second factor. A write also needs that factor proven on the session in the last 10 minutes.',
  },
  async (ctx, next) => {
    const { user, isSystemAdmin, withheldSystemRole } = ctx.var;

    if (withheldSystemRole) throw stepUpRequired(withheldSystemRole);
    if (!isSystemAdmin) {
      await sendSecurityInboxEmail('sysadmin-fail', { ip: getIp(ctx) ?? 'unknown', route: scrubUrl(ctx.req.path) }, user.id);
      throw new AppError(403, 'no_sysadmin', 'warn', { meta: { user: user.id } });
    }

    await next();
  },
);
