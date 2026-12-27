// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { ProductEntityType } from 'shared';
import { errorTitle } from '#/core/app-error';
import type { DbContext, Env } from '#/core/context';
import { accessFrom } from '#/permissions/access';
import { problemJsonType } from '#/schemas/error-response-schemas';

/** Link preview metadata for a shared row's short link. */
export interface ShareUnfurl {
  title: string;
  description: string;
  /** Frontend image path; defaults to `/thumbnail.jpg`. */
  image?: string;
}

/** Visitor projection for a shared product row; `view` runs in a read-only tenant transaction and `schema` strips undeclared fields. */
export interface VisitorView<TRow = Record<string, unknown>, S extends z.ZodType = z.ZodType> {
  schema: S;
  // biome-ignore lint/style/useConsistentMethodSignatures: a registry holds this for any row, which the method form's looser parameter check allows
  view(ctx: DbContext, row: TRow): Promise<z.input<S>> | z.input<S>;
  unfurl: (view: z.output<S>) => ShareUnfurl;
}

/** Registered visitor views keyed by product entity type. */
export const mountedVisitorViews = new Map<ProductEntityType, VisitorView>();

/** Stores the visitor's link code on context, sets anti-indexing/no-referrer headers, and returns updated access. */
export const presentLinkCode = (ctx: Context<Env>, linkCode: string) => {
  ctx.header('Referrer-Policy', 'no-referrer');
  ctx.header('X-Robots-Tag', 'noindex, nofollow');
  ctx.set('linkCode', linkCode);
  return accessFrom(ctx);
};

/** Returns a constant 404 Problem Details body for every rejected share read to avoid leaking existence or timing details. */
export const shareNotFound = (ctx: Context) => {
  const body = { type: 'not_found', title: errorTitle('not_found', 404), status: 404, detail: 'This link opens nothing.', severity: 'warn' } as const;
  return ctx.json(body, 404, { 'Content-Type': problemJsonType });
};
