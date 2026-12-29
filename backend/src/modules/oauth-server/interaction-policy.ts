// review:unreviewed

import type { IncomingMessage, ServerResponse } from 'node:http';
import { Context } from 'hono';
import { interactionPolicy } from 'oidc-provider';
import { appConfig } from 'shared';
import type { Env } from '#/core/context';
import { findSession } from '#/modules/auth/core';

/** Builds the interaction policy with a login check requiring the browser's app session to match the OIDC session user. */
export function appInteractionPolicy(): interactionPolicy.DefaultPolicy {
  const policy = interactionPolicy.base();
  const login = policy.get('login');
  if (!login) throw new Error('The base interaction policy has no login prompt');
  login.checks.add(
    new interactionPolicy.Check(
      'app_session',
      'the app session in this browser does not belong to the signed-in account',
      // Error returned when `prompt=none` fails this check.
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

/** Returns the user id for the active app session on `req`, or null without one (`res` is never written). */
async function appSessionUserId(req: IncomingMessage, res: ServerResponse): Promise<string | null> {
  const headers = new Headers();
  for (const name of ['cookie', 'x-forwarded-for']) {
    const value = req.headers[name];
    if (typeof value === 'string') headers.set(name, value);
  }
  const ctx = new Context<Env>(new Request(appConfig.oauthUrl, { headers }), { env: { incoming: req, outgoing: res } });
  return (await findSession(ctx, { embedded: false }))?.user.id ?? null;
}
