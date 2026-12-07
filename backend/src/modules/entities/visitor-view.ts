import type { z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { DbContext } from '#/core/context';

/** The unfurl of a share's short link in a chat. */
export interface ShareUnfurl {
  title: string;
  description: string;
  /** A path on the frontend; the app's `/thumbnail.jpg` when absent. */
  image?: string;
}

/**
 * What a share link shows a visitor of one product type, which its module declares as `visitorView`. The answer is
 * `schema`, parsed: a field it does not declare never reaches the visitor, and it names no id but the row's own and its
 * files'. `view` builds it from a row the permission engine opened, in a read-only transaction of the row's tenant.
 * `unfurl` gives the short link's page from the answer alone.
 */
export interface VisitorView<TRow = Record<string, unknown>, S extends z.ZodType = z.ZodType> {
  schema: S;
  // Methods: a view typed to its module's own row is assignable where the registry holds the base type.
  view(ctx: DbContext, row: TRow): Promise<z.input<S>> | z.input<S>;
  unfurl(view: z.output<S>): ShareUnfurl;
}

/**
 * Keeps a share's answer out of sight: the page it opens sends no `Referer` with the code, and no search engine keeps
 * it. The answer's `private, no-store` is the API's default.
 */
export const setShareAnswerHeaders = (ctx: Context) => {
  ctx.header('Referrer-Policy', 'no-referrer');
  ctx.header('X-Robots-Tag', 'noindex, nofollow');
};
