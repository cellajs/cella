// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { requireSwitchOn } from '#/middlewares/config-switch';
import { approveSubmissionsOp } from '#/modules/submissions/operations/approve-submissions';
import { batchDeleteSubmissionsOp } from '#/modules/submissions/operations/batch-delete-submissions';
import { createSubmissionOp } from '#/modules/submissions/operations/create-submission';
import { listSubmissionsOp } from '#/modules/submissions/operations/list-submissions';
import { submissionRoutes } from '#/modules/submissions/submissions-routes';
import { readListPage } from '#/utils/list-page';
import { log } from '#/utils/logger';

const app = new OpenAPIHono<Env>();

app.openapi(submissionRoutes.createSubmission, async (ctx) => {
  const input = ctx.req.valid('json');
  if (input.kind === 'waitlist') requireSwitchOn({ feature: 'waitlist' });
  const stored = createSubmissionOp(ctx, input);
  // Waitlist and info responses never wait: their timing would reveal whether an address has an account or is listed.
  if (input.kind === 'contact') await stored;
  else stored.catch((err) => log.error('Failed to store a submission', { err }));
  return ctx.body(null, 204);
});

app.openapi(submissionRoutes.listSubmissions, async (ctx) => {
  const query = ctx.req.valid('query');
  return ctx.json(await readListPage(ctx, query, (page) => listSubmissionsOp(ctx, query, page)), 200);
});

app.openapi(submissionRoutes.approveSubmissions, async (ctx) => ctx.json(await approveSubmissionsOp(ctx, ctx.req.valid('json').ids), 200));

app.openapi(submissionRoutes.batchDeleteSubmissions, async (ctx) => ctx.json(await batchDeleteSubmissionsOp(ctx, ctx.req.valid('json').ids), 200));

export const submissionHandlers = app;
