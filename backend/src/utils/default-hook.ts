// review:unreviewed

import { type Hook, z } from '@hono/zod-openapi';
import { AppError, type ErrorKey } from '#/core/app-error';
import type { Env } from '#/core/context';
import { isFromAnotherRelease } from '#/middlewares/release-header';

/**
 * A failed validation returns 400, never 403: it is a malformed request, not a permission verdict.
 * Only the first issue travels: a `ZodError`'s message and stack list every issue.
 */
export const defaultHook: Hook<unknown, Env, '', unknown> = (result, ctx) => {
  if (!result.success && result.error instanceof z.ZodError) {
    const issue = result.error.issues[0];
    const { message, code } = issue;

    // A page on another release may send a body this release cannot read: it holds the write and looks for the new release.
    if (isFromAnotherRelease(ctx)) throw new AppError(400, 'update_required', 'warn', { message, meta: { field: issue.path.join('.') } });

    // A custom type from `refineWithType` has its own texts; any other issue takes `form.{code}` and Zod's message.
    const customType = code === 'custom' && 'params' in issue ? (issue.params?.type as ErrorKey | undefined) : undefined;
    const type = customType ?? (`form.${code}` satisfies ErrorKey);

    // `field`, not `path`: the body's `path` is the request's.
    throw new AppError(400, type, 'error', { message: customType ? undefined : message, meta: { field: issue.path.join('.') } });
  }
};
