// review:unreviewed

import { z } from '@hono/zod-openapi';
import { type TOptions, t } from 'i18next';
import { appConfig, roles } from 'shared';
import { isCDNUrl } from 'shared/is-cdn-url';
import { batchDeleteMax, pageSizeCap } from 'shared/sync/sync-pace';
import type { TemplateErrorKey } from '#/core/error';
import { maxLength } from '#/db/utils/constraints';
import countries from '#json/countries.json';

export { maxLength };

/** A boolean query param; left unnamed, it inlines into each param and gets no component schema in the docs. */
export const booleanTransformSchema = z
  .union([z.enum(['true', 'false']), z.boolean()])
  .default('false')
  .transform((value) => value === true || value === 'true');

export const entityTypeSchema = z.enum(appConfig.entityTypes);

export const channelEntityTypeSchema = z.enum(appConfig.channelEntityTypes);

export const productEntityTypeSchema = z.enum(appConfig.productEntityTypes);

/** A zod error param translated when a value fails: schemas are built before the server initializes i18n. */
export const translatedError = (key: `error:${TemplateErrorKey}`, options: TOptions = {}): { error: () => string } => ({
  error: () => t(key, options),
});

const lengthError = (name: string, min: number) => translatedError('error:invalid_between_num', { name, min, max: maxLength.field });

export const validIdSchema = z.string().max(maxLength.id);

export const validUuidSchema = z.uuid(translatedError('error:invalid_id'));

/** A path parameter of a route that takes `?slug=true`: an id, or a slug as long as the slug column holds. */
export const validIdOrSlugSchema = z.string().max(maxLength.field);

export const validTempIdSchema = z
  .string()
  .max(maxLength.id)
  .regex(/^temp-/, { message: 'ID must start with "temp-"' });

export const cookieSchema = z.string().max(maxLength.field);

export const languageSchema = z.enum(appConfig.languageCodes);

const countryCodes = new Set(countries.map(({ code }) => code));

/** An ISO 3166-1 alpha-2 code that `shared/json/countries.json` lists, the codes the country field offers. */
export const regionCodeSchema = z
  .string()
  .max(2)
  .regex(/^[A-Z]{2}$/, translatedError('error:invalid_country'))
  .refine((code) => countryCodes.has(code), translatedError('error:invalid_country'))
  .openapi({ description: 'ISO 3166-1 alpha-2 country code.', example: 'NL' });

const isTimeZone = (zone: string) => {
  try {
    return !!new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return false;
  }
};

/** An IANA time zone id the runtime knows, an alias such as Asia/Calcutta included. */
export const timeZoneSchema = z
  .string()
  .max(maxLength.field)
  .refine(isTimeZone, translatedError('error:invalid_timezone'))
  .openapi({ description: 'IANA time zone id.', example: 'Europe/Amsterdam' });

export const tenantOnlyParamSchema = z.object({ tenantId: validIdSchema });

/** Tenant and organization params, for RLS-enabled routes. */
export const tenantOrgParamSchema = z.object({ tenantId: validIdSchema, organizationId: validIdSchema });

/** The path of one user, across tenants: a check that the caller sees the user or system admin access decides. */
export const userIdParamSchema = z.object({ userId: validIdSchema });

/** A channel entity by type and id. */
export const channelRefSchema = z.object({ channelId: validIdSchema, channelType: channelEntityTypeSchema });

export type ChannelRef = z.infer<typeof channelRefSchema>;

/** Only a string of digits converts: `z.coerce` would turn `''` and null into 0. */
const integerQuerySchema = (error?: ReturnType<typeof translatedError>) =>
  z.preprocess((value) => (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value), z.int(error).min(0, error));

const directionSchema = z.enum(['asc', 'desc']);

export type OrderDirection = z.infer<typeof directionSchema>;

/** The most results one page holds (AEP-158): absent or 0 means the default, above `max` means `max`. */
export const maxPageSizeSchema = (max: number) => {
  const fallback = Math.min(appConfig.pageSizes.default, max);
  return integerQuerySchema(translatedError('error:invalid_page_size'))
    .optional()
    .transform((size) => Math.min(size || fallback, max))
    .describe(`Most results one page holds. Absent or 0 means ${fallback}; above ${max} means ${max}. A page may hold fewer.`);
};

/** The paging params of a list (AEP-158). */
export const pageQuerySchema = z.object({
  pageToken: z
    .string()
    .max(maxLength.url)
    .optional()
    .describe("The previous page's `nextPageToken`. Every other param except `maxPageSize` and `skip` must match the request that returned it."),
  maxPageSize: maxPageSizeSchema(pageSizeCap),
  skip: integerQuerySchema(translatedError('error:invalid_skip'))
    .default(0)
    .describe("Results to pass over after the page token's position, or from the start without a token."),
});

/** Paging and search: what every list that searches takes. */
export const listQuerySchema = pageQuerySchema.extend({
  q: z
    .string()
    .max(maxLength.field)
    .optional()
    .describe(
      'Search, case- and accent-insensitive. Spaces and commas separate the words, and every word must appear in a searched field; a quote or a minus is part of its word.',
    ),
});

/**
 * A list's `orderBy` (AEP-132), parsed to the `field` and `direction` that `getOrderColumns` takes.
 * @param fallback the `orderBy` when the param is absent
 */
export const orderByQuerySchema = <const F extends readonly string[]>(fields: F, fallback: `${F[number]} ${OrderDirection}`) => {
  const fieldSchema = z.enum(fields);
  const values = fields.flatMap((field) => [field, `${field} asc`, `${field} desc`]);
  return z
    .enum(values, translatedError('error:invalid_order_by', { fields: fields.join(', ') }))
    .default(fallback)
    .transform((value) => {
      const [field, direction = 'asc'] = value.split(' ');
      return { field: fieldSchema.parse(field), direction: directionSchema.parse(direction) };
    })
    .openapi({ description: 'A field to order by, then `asc` or `desc`; ascending when left out.', example: fallback });
};

/** The `field` and `direction` a list query schema's `orderBy` parses to. */
export type OrderBy<S extends z.ZodType<{ orderBy: { field: string; direction: OrderDirection } }>> = z.infer<S>['orderBy'];

const seqRangeShape = {
  afterSeq: z
    .preprocess((value) => (typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value), z.int())
    .optional()
    .describe(
      'Range fetch: return the rows whose `seq` is above this value. Requires untilSeq. A row not sequenced yet holds a `seq` below 0, which a fetch from the lowest safe integer returns too.',
    ),
  untilSeq: integerQuerySchema().optional().describe('Range fetch: the last sequence value to return. Requires afterSeq.'),
};

interface SeqRangeQuery {
  afterSeq?: number;
  untilSeq?: number;
  q?: string;
  pageToken?: string;
  skip: number;
}

/** A range fetch pairs both bounds and takes no search, no page token and no skip. */
const refineSeqRange = ({ afterSeq, untilSeq, q, pageToken, skip }: SeqRangeQuery, ctx: z.RefinementCtx) => {
  if (afterSeq === undefined && untilSeq === undefined) return;
  if (afterSeq === undefined || untilSeq === undefined) {
    ctx.addIssue({ code: 'custom', path: [afterSeq === undefined ? 'afterSeq' : 'untilSeq'], message: 'A range fetch needs afterSeq and untilSeq' });
  } else if (afterSeq >= untilSeq) {
    ctx.addIssue({ code: 'custom', path: ['untilSeq'], message: 'untilSeq must be higher than afterSeq' });
  }
  if (q?.trim()) ctx.addIssue({ code: 'custom', path: ['q'], message: 'A range fetch takes no search' });
  if (pageToken || skip > 0)
    ctx.addIssue({
      code: 'custom',
      path: [pageToken ? 'pageToken' : 'skip'],
      message: 'A range fetch takes no page token and no skip: the next chunk starts after the last position received',
    });
};

/** A product list query, or with both bounds a range fetch: rows in (afterSeq, untilSeq], deleted rows included. */
export const productListQuerySchema = <T extends z.ZodRawShape>(shape: T) =>
  listQuerySchema
    .extend({ ...seqRangeShape, ...shape })
    // TypeScript cannot see the range and paging keys through a generic `extend`.
    .superRefine((query, ctx) => refineSeqRange(query as SeqRangeQuery, ctx));

/**
 * True returns fully hydrated relations.
 * @public
 */
export const fullResponseQuerySchema = z.object({ fullResponse: booleanTransformSchema.optional() });

const includeOptions = ['counts', 'membership', 'members', 'mfa'] as const;
export type IncludeOption = (typeof includeOptions)[number];

/**
 * A comma-separated query param: absent reads as an empty array, and a value that `item` refuses answers 400.
 * @param item schema of one value, which holds no comma
 */
export const csvQuerySchema = <T extends z.ZodType<unknown, string>>(item: T, maxItems = 50) =>
  z
    .string()
    .max(maxLength.url)
    .optional()
    .transform((value) =>
      (value ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean),
    )
    .pipe(z.array(item).max(maxItems))
    .openapi({ description: 'Comma-separated values' });

export const includeQuerySchema = csvQuerySchema(z.enum(includeOptions));

export const slugIncludeQuerySchema = z.object({ slug: booleanTransformSchema.optional(), include: includeQuerySchema });

/** The query of every channel list: the caller's memberships, or with `memberUserId` that user's. */
export const channelListQuerySchema = listQuerySchema.extend({
  orderBy: orderByQuerySchema(['id', 'name', 'createdAt', 'displayOrder'], 'displayOrder asc'),
  memberUserId: validUuidSchema
    .optional()
    .describe('Lists the rows in which this user is a member, in the organizations where the caller sees them.'),
  role: z.enum(roles.all).optional(),
  excludeHidden: booleanTransformSchema,
  include: includeQuerySchema,
});

/**
 * What the list of a channel below the organization adds to `channelListQuerySchema`.
 * @public
 */
export const nestedChannelListShape = {
  organizationId: validIdSchema.optional(),
  includeArchived: booleanTransformSchema,
  scope: z
    .enum(['memberships', 'organization'])
    .default('memberships')
    .describe(
      '`organization` lists every row the caller reads in `organizationId`, beyond their memberships. It needs `organizationId` and takes no `memberUserId` and no `role`.',
    ),
};

/** A body naming one to `maxItems` rows by id. */
export const idsBodySchema = (maxItems = batchDeleteMax) =>
  z.object({
    ids: z
      .array(validIdSchema)
      .min(1, translatedError('error:invalid_min_items', { min: 'one', name: 'ID' }))
      .max(maxItems, translatedError('error:invalid_max_items', { max: maxItems, name: 'ID' })),
  });

/** The `Location` header of a redirect. */
export const locationSchema = z.object({ Location: z.string() });

/** superRefine validator carrying a custom error type, which `defaultHook` reads from `params.type` for i18n. */
export const refineWithType =
  <T>(check: (val: T) => boolean, errorType: TemplateErrorKey) =>
  (val: T, ctx: z.RefinementCtx) => {
    if (!check(val)) ctx.addIssue({ code: 'custom', message: t(`error:${errorType}`), input: val, params: { type: errorType } });
  };

/** A bounded list of ids that names each row once. */
export const uniqueIdsSchema = (maxItems = 50) =>
  validUuidSchema
    .array()
    .max(maxItems)
    .refine((ids) => new Set(ids).size === ids.length, 'IDs must be unique');

/**
 * A record of at most `maxKeys` keys, counted before any value parses: an oversized record fails with one issue.
 * @public
 */
export const boundedRecord = <V extends z.ZodType>(value: V, maxKeys: number) =>
  z
    .preprocess(
      (input, ctx) => {
        if (input && typeof input === 'object' && Object.keys(input).length > maxKeys) {
          ctx.addIssue({ code: 'custom', message: `At most ${maxKeys} keys` });
        }
        return input;
      },
      z.record(z.string(), value),
    )
    .openapi({ maxProperties: maxKeys });

/**
 * A refine check: no two items share a slug.
 * @public
 */
export const noDuplicateSlugsRefine = (items: { slug: string }[]) => new Set(items.map((i) => i.slug)).size === items.length;

/** Scheme and host are case-insensitive; userinfo, path, query and fragment are not. */
const lowercaseSchemeAndHost = (url: string) => {
  const match = /^([a-z][a-z\d+.-]*:\/\/)([^/\\?#]*)(.*)$/is.exec(url);
  if (!match) return url;
  const [, scheme, authority, rest] = match;
  const hostStart = authority.lastIndexOf('@') + 1;
  return `${scheme.toLowerCase()}${authority.slice(0, hostStart)}${authority.slice(hostStart).toLowerCase()}${rest}`;
};

/** An https URL, trimmed, with its scheme and host lowercased. */
export const validUrlSchema = z
  .string()
  .max(maxLength.url)
  .startsWith('https://', translatedError('error:invalid_url'))
  .transform((str) => lowercaseSchemeAndHost(str.trim()));

/** Control characters are `\x` escapes: Python's `re` refuses `\p{Cc}` and Go's RE2 refuses `\u`. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters are what the pattern refuses
const namePattern = /^[^\x00-\x1F\x7F-\x9F<>]+$/;
/** Email clients turn these into links, and an invitation shows its sender's and channel's names. A bare `booking.com` stays a name. */
const webAddress = /:\/\/|\bwww\./i;
export const validNameSchema = z
  .string()
  .trim()
  .min(1, lengthError('Name', 1))
  .max(maxLength.field, lengthError('Name', 1))
  .regex(namePattern, translatedError('error:invalid_name'))
  .refine((name) => !webAddress.test(name), translatedError('error:invalid_name'));

/** An email address, trimmed and lowercased before it is checked; the raw input is bounded first. */
export const validEmailSchema = z
  .string()
  .max(maxLength.field, lengthError('Email', 4))
  .trim()
  .toLowerCase()
  .pipe(z.email(translatedError('error:invalid_email')).min(4, lengthError('Email', 4)).max(maxLength.field, lengthError('Email', 4)))
  .openapi({ type: 'string', format: 'email', minLength: 4, maxLength: maxLength.field });

const canonicalDomainPattern = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
/** A host name with at least one dot, trimmed and lowercased before it is checked. */
export const validDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(
    z
      .string()
      .min(4, lengthError('Domain', 4))
      .max(maxLength.field, lengthError('Domain', 4))
      .regex(canonicalDomainPattern, translatedError('error:invalid_domain')),
  )
  .openapi({ type: 'string', format: 'hostname', minLength: 4, maxLength: maxLength.field, pattern: canonicalDomainPattern.source });

// Both cases are spelled out: an OpenAPI pattern carries no flags, and this schema takes upper-case slugs.
// Each group starts with a dash: otherwise a refused slug backtracks exponentially.
const slugPattern = /^[a-zA-Z0-9]+(-{1,3}[a-zA-Z0-9]+)*$/;
/** A slug of 2 to 255 characters, lowercased once it is checked. */
export const validSlugSchema = z
  .string()
  .min(2, lengthError('Slug', 2))
  .max(maxLength.field, lengthError('Slug', 2))
  .regex(slugPattern, translatedError('error:invalid_slug'))
  .transform((str) => str.toLowerCase().trim());

/** Trimmed before a superRefine checks the URL: the allowed CDN hosts come from runtime config. */
export const validCDNUrlSchema = z
  .string()
  .trim()
  .max(maxLength.url)
  .superRefine(refineWithType((url: string) => isCDNUrl(url), 'invalid_cdn_url'));
