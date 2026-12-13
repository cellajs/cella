// review status:unreviewed

import { redactUrl } from 'shared/telemetry/redact-url';
import { AppError } from '#/core/error';
import { xMiddleware } from '#/core/x-middleware';
import { sendSecurityInboxEmail, stepUpRequired } from '#/modules/auth/core';
import { getIp } from '#/utils/get-ip';

/** Admits only `isSystemAdmin`, which `userGuard` sets only from an allow-listed IP with a second factor. */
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
    const { user, isSystemAdmin, systemRoleStepUpMethods } = ctx.var;

    if (systemRoleStepUpMethods) throw stepUpRequired(systemRoleStepUpMethods);
    if (!isSystemAdmin) {
      await sendSecurityInboxEmail('sysadmin-fail', { ip: getIp(ctx) ?? 'unknown', route: redactUrl(ctx.req.path) }, user.id);
      throw new AppError(403, 'no_sysadmin', 'warn', { meta: { user: user.id } });
    }

    await next();
  },
);
