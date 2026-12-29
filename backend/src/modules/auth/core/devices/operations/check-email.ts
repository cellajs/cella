// review:unreviewed

import type { RequestContext } from '#/core/context';
import { isRecognizedBrowser } from '#/modules/auth/core/devices/operations/recognized-browser';

/** Whether this browser may learn that `email` has an account: it signed in to it before. */
export async function checkEmailOp(ctx: RequestContext, email: string) {
  return { recognized: await isRecognizedBrowser(ctx, email) };
}
