// review:unreviewed

import { redactText } from 'shared/telemetry/redact';
import { AppError } from '#/core/app-error';
import { xMiddleware } from '#/core/x-middleware';
import { sendSecurityInboxEmail, stepUpRequiredError } from '#/modules/auth/core';
import { getIp } from '#/utils/get-ip';

/** Admits only `isSystemAdmin`, which `userGuard` sets only from an allow-listed IP on a session that proved a second factor. */
export const sysAdminGuard = xMiddleware(
  {
    functionName: 'sysAdminGuard',
    type: 'x-guard',
    errors: [403],
    requires: ['session'],
    name: 'System admin',
    description:
      'Requires the system admin role, a request from an allowed IP address and a session that proved a second factor. A write needs that proof from the last 10 minutes.',
  },
  async (ctx, next) => {
    const { user, isSystemAdmin, systemRoleStepUpMethods } = ctx.var;

    if (systemRoleStepUpMethods) throw stepUpRequiredError(systemRoleStepUpMethods);
    if (!isSystemAdmin) {
      await sendSecurityInboxEmail('sysadmin-fail', { ip: getIp(ctx) ?? 'unknown', route: redactText(ctx.req.path) }, user.id);
      throw new AppError(403, 'no_sysadmin', 'warn', { meta: { user: user.id } });
    }

    await next();
  },
);
