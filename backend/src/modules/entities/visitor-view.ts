// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { ProductEntityType } from 'shared';
import type { DbContext, Env } from '#/core/context';
import { errorTitle } from '#/core/error';
import { accessFrom } from '#/permissions/access';
import { problemJsonType } from '#/schemas/error-response-schemas';

/** The unfurl of a shared row's short link in a chat. */
export interface ShareUnfurl {
  title: string;
  description: string;
  /** A path on the frontend; the app's `/thumbnail.jpg` when absent. */
  image?: string;
}

/**
 * What a shared row's link shows a visitor; `view` gets a row the permission engine opened, in a read-only tenant transaction.
 * `schema` parses the answer, which no undeclared field passes; the answer names no id but the row's and its files'.
 */
export interface VisitorView<TRow = Record<string, unknown>, S extends z.ZodType = z.ZodType> {
  schema: S;
  // Methods: a visitor view typed to its module's own row is assignable where the registry holds the base type.
  // biome-ignore lint/style/useConsistentMethodSignatures: a registry holds this for any row, which the method form's looser parameter check allows
  view(ctx: DbContext, row: TRow): Promise<z.input<S>> | z.input<S>;
  unfurl: (view: z.output<S>) => ShareUnfurl;
}

/** The visitor view of each product type whose module mounts `visitorHandlers`. */
export const mountedVisitorViews = new Map<ProductEntityType, VisitorView>();

/**
 * Sets the link code the visitor presents and keeps it out of referrers and search engines; `no-store` is the API's default.
 * @returns The visitor's access, which counts the code.
 */
export const presentLinkCode = (ctx: Context<Env>, linkCode: string) => {
  ctx.header('Referrer-Policy', 'no-referrer');
  ctx.header('X-Robots-Tag', 'noindex, nofollow');
  ctx.set('linkCode', linkCode);
  return accessFrom(ctx);
};

/** Answers every refused share read with identical bytes, without the request id, path and time of an error body. */
export const shareNotFound = (ctx: Context) => {
  const body = { type: 'not_found', title: errorTitle('not_found', 404), status: 404, detail: 'This link opens nothing.', severity: 'warn' } as const;
  return ctx.json(body, 404, { 'Content-Type': problemJsonType });
};
