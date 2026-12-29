// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env, RequestContext } from '#/core/context';
import { launchStepRejectionPage, type StorageExchange, storagePage } from '#/modules/auth/flows/lti/helpers/platform-storage-pages';
import { registeredPage, registrationRejectionPage } from '#/modules/auth/flows/lti/helpers/registration-page';
import { authLtiRoutes, ltiConnectionRoutes, ltiContextRoutes } from '#/modules/auth/flows/lti/lti-routes';
import type { ltiLoginParamsSchema } from '#/modules/auth/flows/lti/lti-schema';
import { createLtiRegistrationLinkOp } from '#/modules/auth/flows/lti/operations/create-lti-registration-link';
import { deleteLtiConnectionOp } from '#/modules/auth/flows/lti/operations/delete-lti-connection';
import { finishLtiLaunchOp, redeemLtiHandoffOp } from '#/modules/auth/flows/lti/operations/finish-lti-launch';
import { getLtiKeySetOp } from '#/modules/auth/flows/lti/operations/get-lti-key-set';
import { initiateLtiLoginOp } from '#/modules/auth/flows/lti/operations/initiate-lti-login';
import { listLtiConnectionsOp } from '#/modules/auth/flows/lti/operations/list-lti-connections';
import { listLtiContextsOp } from '#/modules/auth/flows/lti/operations/list-lti-contexts';
import { receiveLtiLaunchOp } from '#/modules/auth/flows/lti/operations/receive-lti-launch';
import { registerLtiPlatformOp } from '#/modules/auth/flows/lti/operations/register-lti-platform';
import { updateLtiConnectionOp } from '#/modules/auth/flows/lti/operations/update-lti-connection';
import { readListPage, sliceOf } from '#/utils/list-page';

const app = new OpenAPIHono<Env>();

// Rejections return an HTML error page with their HTTP status: the platform frame displays the outcome.
app.openapi(authLtiRoutes.registerLtiPlatform, async (ctx) => {
  try {
    await registerLtiPlatformOp(ctx.req.valid('query'));
    return registeredPage(ctx);
  } catch (err) {
    return registrationRejectionPage(ctx, err);
  }
});

const respondWithStoragePage = async (ctx: RequestContext, step: () => Promise<StorageExchange>) => {
  try {
    return storagePage(ctx, await step());
  } catch (err) {
    return launchStepRejectionPage(ctx, err);
  }
};

const respondToLogin = (ctx: RequestContext, params: z.infer<typeof ltiLoginParamsSchema>) =>
  respondWithStoragePage(ctx, () => initiateLtiLoginOp(params));

app.openapi(authLtiRoutes.initiateLtiLogin, (ctx) => respondToLogin(ctx, ctx.req.valid('query')));

app.openapi(authLtiRoutes.initiateLtiLoginByPost, (ctx) => {
  const form = ctx.req.valid('form');
  return respondToLogin(ctx, { ...form, lti_storage_target: form.lti_storage_target ?? ctx.req.valid('query').lti_storage_target });
});

app.openapi(authLtiRoutes.receiveLtiLaunch, (ctx) => respondWithStoragePage(ctx, () => receiveLtiLaunchOp(ctx.req.valid('form'))));

app.openapi(authLtiRoutes.getLtiKeySet, async (ctx) =>
  ctx.json(await getLtiKeySetOp(ctx.req.valid('param').connectionId), 200, { 'Cache-Control': 'public, max-age=300' }),
);

app.openapi(authLtiRoutes.finishLtiLaunch, async (ctx) => {
  try {
    return ctx.redirect(await finishLtiLaunchOp(ctx, ctx.req.valid('form')), 303);
  } catch (err) {
    return launchStepRejectionPage(ctx, err);
  }
});

app.openapi(authLtiRoutes.redeemLtiHandoff, async (ctx) =>
  ctx.json({ token: await redeemLtiHandoffOp(ctx, ctx.req.valid('json').code) }, 200, { 'Cache-Control': 'no-store' }),
);

export const authLtiHandlers = app;

const contextApp = new OpenAPIHono<Env>();

contextApp.openapi(ltiContextRoutes.listLtiContexts, async (ctx) => {
  const query = ctx.req.valid('query');
  return ctx.json(await readListPage(ctx, query, (page) => listLtiContextsOp(ctx, query, page)), 200);
});

export const ltiContextHandlers = contextApp;

const connectionApp = new OpenAPIHono<Env>();

connectionApp.openapi(ltiConnectionRoutes.listLtiConnections, async (ctx) => {
  const connections = await listLtiConnectionsOp(ctx);
  return ctx.json(await readListPage(ctx, ctx.req.valid('query'), async (page) => sliceOf(connections, page)), 200);
});

connectionApp.openapi(ltiConnectionRoutes.createLtiRegistrationLink, async (ctx) => ctx.json(await createLtiRegistrationLinkOp(ctx), 200));

connectionApp.openapi(ltiConnectionRoutes.updateLtiConnection, async (ctx) =>
  ctx.json(await updateLtiConnectionOp(ctx, ctx.req.valid('param').ltiConnectionId, ctx.req.valid('json')), 200),
);

connectionApp.openapi(ltiConnectionRoutes.deleteLtiConnection, async (ctx) => {
  await deleteLtiConnectionOp(ctx, ctx.req.valid('param').ltiConnectionId);
  return ctx.body(null, 204);
});

export const ltiConnectionHandlers = connectionApp;
