// review:unreviewed

import { z } from '@hono/zod-openapi';
import { type TOptions, t } from 'i18next';
import { appConfig, hierarchy, roles } from 'shared';
import { batchDeleteMax, pageSizeCap } from 'shared/api-constants';
import { isCDNUrl } from 'shared/is-cdn-url';
import { isUuid } from 'shared/utils/entity-id';
import type { TemplateErrorKey } from '#/core/app-error';
import { maxLength } from '#/db/utils/constraints';
import countries from '#json/countries.json';

export { maxLength };

/** Unnamed boolean query param that OpenAPI inlines per parameter. */
export const booleanTransformSchema = z
  .union([z.enum(['true', 'false']), z.boolean()])
  .default('false')
  .transform((value) => value === true || value === 'true');

export const entityTypeSchema = z.enum(hierarchy.allTypes);

export const channelEntityTypeSchema = z.enum(hierarchy.channelTypes);

export const productEntityTypeSchema = z.enum(hierarchy.productTypes);

/** Lazy i18n error factory for schemas constructed before i18n initializes. */
export const translatedError = (key: `error:${TemplateErrorKey}`, options: TOptions = {}): { error: () => string } => ({
  error: () => t(key, options),
});

const lengthError = (name: string, min: number) => translatedError('error:invalid_between_num', { name, min, max: maxLength.field });

export const validIdSchema = z.string().max(maxLength.id);

export const validUuidSchema = z.uuid(translatedError('error:invalid_id'));

/** Path parameter accepting an id or slug for `?slug=true` routes. */
export const validIdOrSlugSchema = z.string().max(maxLength.field);

export const validTempIdSchema = z
  .string()
  .max(maxLength.id)
  .regex(/^temp-/, { message: 'ID must start with "temp-"' });

export const cookieSchema = z.string().max(maxLength.field);

export const languageSchema = z.enum(appConfig.languageCodes);

/** A moment in a request body: ISO 8601 with `Z` or an offset. */
export const dateTimeSchema = z
  .string()
  .max(64)
  .pipe(z.iso.datetime({ offset: true }))
  .openapi({ format: 'date-time' });

const countryCodes = new Set(countries.map(({ code }) => code));

/** ISO 3166-1 alpha-2 country code from `shared/json/countries.json`. */
export const regionCodeSchema = z
  .string()
  .max(2)
  .regex(/^[A-Z]{2}$/, translatedError('error:invalid_country'))
  .refine((code) => countryCodes.has(code), translatedError('error:invalid_country'))
  .openapi({ description: 'ISO 3166-1 alpha-2 country code.', example: 'NL' });

/** Valid IANA time zone identifier recognized by the runtime, including aliases. */
export const timeZoneSchema = z
  .string()
  .max(maxLength.field)
  .refine(isTimeZone, translatedError('error:invalid_timezone'))
  .openapi({ description: 'IANA time zone identifier.', example: 'Europe/Amsterdam' });

function isTimeZone(zone: string) {
  try {
    return !!new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return false;
  }
}

/** The organization param of every route inside an organization, lowercased like the stored id; the guards read the raw param and lowercase it too. */
export const organizationParamSchema = z.object({ organizationId: validIdSchema.toLowerCase() });

/** The tenant param of the system admin routes `/tenants/{tenantId}`: the id of the tenant's organization. */
export const tenantParamSchema = z.object({ tenantId: validUuidSchema.toLowerCase() });

/** Cross-tenant user path param; visibility is enforced by caller access or system admin role. */
export const userIdParamSchema = z.object({ userId: validIdSchema });

/** Channel entity reference by type and id. */
export const channelRefSchema = z.object({ channelId: validIdSchema, channelType: channelEntityTypeSchema });

export type ChannelRef = z.infer<typeof channelRefSchema>;

/** Parses non-negative integer query strings without coercing empty or null values to 0. */
const integerQuerySchema = (error?: ReturnType<typeof translatedError>) =>
  z.preprocess((value) => (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value), z.int(error).min(0, error));

const directionSchema = z.enum(['asc', 'desc']);

export type OrderDirection = z.infer<typeof directionSchema>;

/** Page size query param (AEP-158): defaults when absent or 0, capped at `max`. */
export function maxPageSizeSchema(max: number) {
  const fallback = Math.min(appConfig.pageSizes.default, max);
  return integerQuerySchema(translatedError('error:invalid_page_size'))
    .optional()
    .transform((size) => Math.min(size || fallback, max))
    .describe(`Maximum number of results per page. Defaults to ${fallback} when omitted or 0, capped at ${max}; a page may return fewer items.`);
}

/** Pagination query params (AEP-158). */
export const pageQuerySchema = z.object({
  pageToken: z
    .string()
    .max(maxLength.url)
    .optional()
    .describe(
      'Opaque `nextPageToken` from the previous page. All other query parameters except `maxPageSize` and `skip` must match the request that issued it.',
    ),
  maxPageSize: maxPageSizeSchema(pageSizeCap),
  skip: integerQuerySchema(translatedError('error:invalid_skip'))
    .default(0)
    .describe('Number of results to skip after the `pageToken` position, or from the start when `pageToken` is omitted.'),
});

/** Pagination and search query params for searchable lists. */
export const listQuerySchema = pageQuerySchema.extend({
  q: z
    .string()
    .max(maxLength.field)
    .optional()
    .describe(
      'Case- and accent-insensitive search query. Terms separated by spaces or commas must all match a searched field; quotes and hyphens are treated as literal characters.',
    ),
});

/** Parses an AEP-132 `orderBy` query param into `{ field, direction }`, defaulting to `fallback`. */
export function orderByQuerySchema<const F extends readonly string[]>(fields: F, fallback: `${F[number]} ${OrderDirection}`) {
  const fieldSchema = z.enum(fields);
  const values = fields.flatMap((field) => [field, `${field} asc`, `${field} desc`]);
  return z
    .enum(values, translatedError('error:invalid_order_by', { fields: fields.join(', ') }))
    .default(fallback)
    .transform((value) => {
      const [field, direction = 'asc'] = value.split(' ');
      return { field: fieldSchema.parse(field), direction: directionSchema.parse(direction) };
    })
    .openapi({ description: 'Sort field with an optional `asc` or `desc` direction (defaults to `asc`).', example: fallback });
}

/** Parsed `{ field, direction }` type inferred from an `orderBy` query schema. */
export type OrderBy<S extends z.ZodType<{ orderBy: { field: string; direction: OrderDirection } }>> = z.infer<S>['orderBy'];

const rangeListQuerySchema = listQuerySchema.extend({
  afterSeq: z
    .preprocess((value) => (typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value), z.int())
    .optional()
    .describe(
      'Lower exclusive `seq` bound for a range fetch; requires `untilSeq`. Unsequenced rows carry a negative `seq` and are included when starting from the minimum safe integer.',
    ),
  untilSeq: integerQuerySchema().optional().describe('Upper inclusive `seq` bound for a range fetch; requires `afterSeq`.'),
});

type RangeListQuery = z.infer<typeof rangeListQuerySchema>;

/** Product list query supporting paginated reads or `(afterSeq, untilSeq]` range fetches including deleted rows. */
export const productListQuerySchema = <T extends z.ZodRawShape>(shape: T) =>
  rangeListQuerySchema
    .extend(shape)
    // TypeScript cannot see the range and paging keys through a generic `extend`.
    .superRefine((query, ctx) => refineSeqRange(query as RangeListQuery, ctx));

/** Validates that range fetches supply both bounds without search, page token, or skip. */
function refineSeqRange({ afterSeq, untilSeq, q, pageToken, skip }: RangeListQuery, ctx: z.RefinementCtx) {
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
}

/**
 * True returns fully hydrated relations.
 * @public
 */
export const fullResponseQuerySchema = z.object({ fullResponse: booleanTransformSchema.optional() });

const includeOptions = ['counts', 'membership', 'members', 'mfa'] as const;
export type IncludeOption = (typeof includeOptions)[number];

/** An over-long string stays a string, which the array schema rejects. */
const splitCsv = (value: unknown) =>
  typeof value === 'string' && value.length <= maxLength.url
    ? value
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
    : value;

/** Comma-separated query param parsed through `item` (no commas per entry); absent parses as `[]`. */
export const csvQuerySchema = <T extends z.ZodType<unknown, string>>(item: T, maxItems = 50) =>
  z
    .preprocess(splitCsv, z.array(item).max(maxItems))
    .default([])
    .openapi({ param: { style: 'form', explode: false }, description: 'Comma-separated list of values.' });

export const includeQuerySchema = csvQuerySchema(z.enum(includeOptions));

export const slugIncludeQuerySchema = z.object({ slug: booleanTransformSchema.optional(), include: includeQuerySchema });

/** Base query schema for channel lists scoped to the caller's or `memberUserId`'s memberships. */
export const channelListQuerySchema = listQuerySchema.extend({
  orderBy: orderByQuerySchema(['id', 'name', 'createdAt', 'displayOrder'], 'displayOrder asc'),
  memberUserId: validUuidSchema.optional().describe('Filter to channels where this user is a member, scoped to organizations visible to the caller.'),
  role: z.enum(roles.all).optional(),
  excludeHidden: booleanTransformSchema,
  include: includeQuerySchema,
});

/**
 * Additional list query fields for nested channels below the organization.
 * @public
 */
export const nestedChannelListShape = {
  organizationId: validIdSchema.optional(),
  includeArchived: booleanTransformSchema,
  onlyArchived: booleanTransformSchema.describe('Lists archived channels alone, whatever `includeArchived` says.'),
  scope: z
    .enum(['memberships', 'organization'])
    .default('memberships')
    .describe(
      "Use `organization` to list all readable channels in `organizationId`, not just the caller's memberships. Requires `organizationId` and cannot be combined with `memberUserId` or `role`.",
    ),
};

/** Request body specifying one to `maxItems` entity ids. */
export const idsBodySchema = (maxItems = batchDeleteMax) =>
  z.object({
    ids: z
      .array(validIdSchema)
      .min(1, translatedError('error:invalid_min_items', { min: 'one', name: 'ID' }))
      .max(maxItems, translatedError('error:invalid_max_items', { max: maxItems, name: 'ID' }))
      .describe(`One to ${maxItems} entity IDs.`),
  });

/** The `Location` header of a redirect. */
export const locationSchema = z.object({ Location: z.string() });

/** `superRefine` helper attaching `params.type` for i18n error handling in `defaultHook`. */
export const refineWithType =
  <T>(check: (val: T) => boolean, errorType: TemplateErrorKey) =>
  (val: T, ctx: z.RefinementCtx) => {
    if (!check(val)) ctx.addIssue({ code: 'custom', message: t(`error:${errorType}`), input: val, params: { type: errorType } });
  };

/** Bounded array of unique UUIDs. */
export const uniqueIdsSchema = (maxItems = 50) =>
  validUuidSchema
    .array()
    .max(maxItems)
    .refine((ids) => new Set(ids).size === ids.length, 'IDs must be unique');

/**
 * Record schema checking the key count before parsing values; oversized inputs fail with one issue.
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

/** Trimmed HTTPS URL with lowercased scheme and host. */
export const validUrlSchema = z
  .string()
  .max(maxLength.url)
  .regex(/^https:\/\//, translatedError('error:invalid_url'))
  .transform((str) => lowercaseSchemeAndHost(str.trim()));

/** Lowercases case-insensitive URL scheme and host while preserving userinfo, path, query, and fragment. */
function lowercaseSchemeAndHost(url: string) {
  const match = /^([a-z][a-z\d+.-]*:\/\/)([^/\\?#]*)(.*)$/is.exec(url);
  if (!match) return url;
  const [, scheme, authority, rest] = match;
  const hostStart = authority.lastIndexOf('@') + 1;
  return `${scheme.toLowerCase()}${authority.slice(0, hostStart)}${authority.slice(hostStart).toLowerCase()}${rest}`;
}

/** Response with a one-use URL. */
export const issuedUrlSchema = z.object({
  url: z.string().describe('URL to open or hand over, carrying a one-use token.'),
  expiresAt: z.string().describe('Timestamp when the URL expires if unused.'),
});

// Control characters use `\x` escapes for compatibility with Python `re` and Go RE2.
// biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters are what the pattern rejects
const namePattern = /^[^\x00-\x1F\x7F-\x9F<>]+$/;
// Blocks URL schemes and `www.` prefixes that email clients auto-link in invitations while allowing bare domains.
const webAddress = /:\/\/|\bwww\./i;
export const validNameSchema = z
  .string()
  .trim()
  .min(1, lengthError('Name', 1))
  .max(maxLength.field, lengthError('Name', 1))
  .regex(namePattern, translatedError('error:invalid_name'))
  .refine((name) => !webAddress.test(name), translatedError('error:invalid_name'));

/** Bounded, trimmed, and lowercased email address. */
export const validEmailSchema = z
  .string()
  .max(maxLength.field, lengthError('Email', 4))
  .trim()
  .toLowerCase()
  .pipe(z.email(translatedError('error:invalid_email')).min(4, lengthError('Email', 4)).max(maxLength.field, lengthError('Email', 4)))
  .openapi({ type: 'string', format: 'email', minLength: 4, maxLength: maxLength.field });

const canonicalDomainPattern = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
/** Trimmed, lowercased hostname containing at least one dot. */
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

// Explicit character ranges satisfy flagless OpenAPI patterns; dash-prefixed groups prevent catastrophic backtracking.
const slugPattern = /^[a-zA-Z0-9]+(-{1,3}[a-zA-Z0-9]+)*$/;
/** Slug of 2 to 255 characters, lowercased after validation; never UUID-shaped, since a URL reads a UUID in a slug position as an id. */
export const validSlugSchema = z
  .string()
  .min(2, lengthError('Slug', 2))
  .max(maxLength.field, lengthError('Slug', 2))
  .regex(slugPattern, translatedError('error:invalid_slug'))
  .refine((str) => !isUuid(str), translatedError('error:invalid_slug'))
  .transform((str) => str.toLowerCase().trim());

/** Trimmed URL validated against allowed CDN hosts from runtime config. */
export const validCDNUrlSchema = z
  .string()
  .trim()
  .max(maxLength.url)
  .superRefine(refineWithType((url: string) => isCDNUrl(url), 'invalid_cdn_url'));
