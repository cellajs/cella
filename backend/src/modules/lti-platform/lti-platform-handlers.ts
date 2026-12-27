// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import type { Env } from '#/core/context';
import { ltiNrps } from '#/lib/lti-vocabulary';
import { autoPostPage, launchRejectionPage } from '#/modules/lti-platform/helpers/launch-pages';
import { ltiLaunchRoutes, ltiMemberRoutes, ltiPlatformRoutes, ltiResourceLinkRoutes, ltiTabRoutes } from '#/modules/lti-platform/lti-platform-routes';
import {
  approveLtiInstallationOp,
  deleteLtiInstallationOp,
  updateLtiInstallationOp,
} from '#/modules/lti-platform/operations/decide-lti-installation';
import { listLtiInstallationsOp } from '#/modules/lti-platform/operations/list-lti-installations';
import { listLtiMembersOp } from '#/modules/lti-platform/operations/list-lti-members';
import {
  createLtiResourceLinkOp,
  deleteLtiResourceLinkOp,
  listLtiInstallationTabsOp,
  listLtiResourceLinksOp,
  listLtiTabsOp,
  updateLtiResourceLinkOp,
} from '#/modules/lti-platform/operations/lti-resource-links';
import { buildLtiLaunchInitiationOp, startLtiLaunchOp } from '#/modules/lti-platform/operations/start-lti-launch';
import { startLtiToolRegistrationOp } from '#/modules/lti-platform/operations/start-lti-tool-registration';
import { readListPage, sliceOf } from '#/utils/list-page';

const app = new OpenAPIHono<Env>();

app.openapi(ltiPlatformRoutes.startLtiToolRegistration, async (ctx) => ctx.json(await startLtiToolRegistrationOp(ctx, ctx.req.valid('json')), 200));

app.openapi(ltiPlatformRoutes.listLtiInstallations, async (ctx) => {
  const query = ctx.req.valid('query');
  const installations = await listLtiInstallationsOp(ctx, query);
  return ctx.json(await readListPage(ctx, query, async (page) => sliceOf(installations, page)), 200);
});

app.openapi(ltiPlatformRoutes.listLtiInstallationTabs, async (ctx) => {
  const query = ctx.req.valid('query');
  const tabs = await listLtiInstallationTabsOp(ctx, ctx.req.valid('param').ltiInstallationId, query);
  return ctx.json(await readListPage(ctx, query, async (page) => sliceOf(tabs, page)), 200);
});

app.openapi(ltiPlatformRoutes.approveLtiInstallation, async (ctx) => {
  return ctx.json(await approveLtiInstallationOp(ctx, ctx.req.valid('param').ltiInstallationId), 200);
});

app.openapi(ltiPlatformRoutes.updateLtiInstallation, async (ctx) => {
  return ctx.json(await updateLtiInstallationOp(ctx, ctx.req.valid('param').ltiInstallationId, ctx.req.valid('json')), 200);
});

app.openapi(ltiPlatformRoutes.deleteLtiInstallation, async (ctx) => {
  await deleteLtiInstallationOp(ctx, ctx.req.valid('param').ltiInstallationId);
  return ctx.body(null, 204);
});

export const ltiPlatformHandlers = app;

const tabs = new OpenAPIHono<Env>();

tabs.openapi(ltiTabRoutes.listLtiTabs, async (ctx) => {
  const query = ctx.req.valid('query');
  const results = await listLtiTabsOp(ctx, query);
  return ctx.json(await readListPage(ctx, query, async (page) => sliceOf(results, page)), 200);
});

export const ltiTabHandlers = tabs;

const resourceLinks = new OpenAPIHono<Env>();

resourceLinks.openapi(ltiResourceLinkRoutes.listLtiResourceLinks, async (ctx) => {
  const query = ctx.req.valid('query');
  const links = await listLtiResourceLinksOp(ctx, query);
  return ctx.json(await readListPage(ctx, query, async (page) => sliceOf(links, page)), 200);
});

resourceLinks.openapi(ltiResourceLinkRoutes.createLtiResourceLink, async (ctx) =>
  ctx.json(await createLtiResourceLinkOp(ctx, ctx.req.valid('json')), 201),
);

resourceLinks.openapi(ltiResourceLinkRoutes.updateLtiResourceLink, async (ctx) => {
  return ctx.json(await updateLtiResourceLinkOp(ctx, ctx.req.valid('param').ltiResourceLinkId, ctx.req.valid('json')), 200);
});

resourceLinks.openapi(ltiResourceLinkRoutes.deleteLtiResourceLink, async (ctx) => {
  await deleteLtiResourceLinkOp(ctx, ctx.req.valid('param').ltiResourceLinkId);
  return ctx.body(null, 204);
});

resourceLinks.openapi(ltiResourceLinkRoutes.startLtiLaunch, async (ctx) =>
  ctx.json(await startLtiLaunchOp(ctx, ctx.req.valid('param').ltiResourceLinkId), 200),
);

export const ltiResourceLinkHandlers = resourceLinks;

const launches = new OpenAPIHono<Env>();

// A 401 carries a rejection page too: the frame shows the outcome either way.
launches.openapi(ltiLaunchRoutes.initiateLtiLaunchLogin, async (ctx) => {
  try {
    return autoPostPage(ctx, await buildLtiLaunchInitiationOp(ctx.req.valid('query').token));
  } catch (err) {
    if (!(err instanceof AppError) || err.status !== 401) throw err;
    return launchRejectionPage(ctx, err);
  }
});

export const ltiLaunchHandlers = launches;

const members = new OpenAPIHono<Env>();

members.openapi(ltiMemberRoutes.listLtiMembers, async (ctx) => {
  const search = new URL(ctx.req.url).search;
  const { container, nextUrl } = await listLtiMembersOp(ctx, ctx.req.valid('param'), ctx.req.valid('query'), search);
  return ctx.json(container, 200, { 'Content-Type': ltiNrps.mediaType, ...(nextUrl && { Link: `<${nextUrl}>; rel="next"` }) });
});

export const ltiMemberHandlers = members;
