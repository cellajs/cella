// review status:unreviewed

import type { IncomingMessage, ServerResponse } from 'node:http';
import { Context } from 'hono';
import { interactionPolicy } from 'oidc-provider';
import { appConfig } from 'shared';
import { findSession } from '#/modules/auth/core';

/**
 * The user of the live app session the request presents, or null without one.
 * @param res - The request's response, which this function never writes.
 */
async function appSessionUserId(req: IncomingMessage, res: ServerResponse): Promise<string | null> {
  const headers = new Headers();
  for (const name of ['cookie', 'x-forwarded-for']) {
    const value = req.headers[name];
    if (typeof value === 'string') headers.set(name, value);
  }
  const ctx = new Context(new Request(appConfig.oauthUrl, { headers }), { env: { incoming: req, outgoing: res } });
  return (await findSession(ctx))?.user.id ?? null;
}

/**
 * Adds a login check: the provider's session counts only while the browser's app session belongs to the same user.
 * Without it, the next person on a shared computer gets a code for the previous person who consented.
 */
export function appInteractionPolicy(): interactionPolicy.DefaultPolicy {
  const policy = interactionPolicy.base();
  const login = policy.get('login');
  if (!login) throw new Error('The base interaction policy has no login prompt');
  login.checks.add(
    new interactionPolicy.Check(
      'app_session',
      'the app session in this browser does not belong to the signed-in account',
      // The error a `prompt=none` request gets.
      'login_required',
      async (ctx) => {
        const accountId = ctx.oidc.session?.accountId;
        const signedIn = accountId && (await appSessionUserId(ctx.req, ctx.res)) === accountId;
        return signedIn ? interactionPolicy.Check.NO_NEED_TO_PROMPT : interactionPolicy.Check.REQUEST_PROMPT;
      },
    ),
  );
  return policy;
}
