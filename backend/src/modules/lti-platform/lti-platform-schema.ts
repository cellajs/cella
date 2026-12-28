// review:unreviewed

import { z } from '@hono/zod-openapi';
import { accessScopes, appConfig } from 'shared';
import { pageSizeCap } from 'shared/api-constants';
import { schemaTags } from '#/core/schema-tags';
import { maxLength } from '#/db/utils/constraints';
import { fetchableUrlSchema } from '#/lib/guarded-fetch';
import { ltiToolConfigurationMember } from '#/lib/lti-vocabulary';
import { ltiTabBlockReasons, ltiTabChannelTypes } from '#/modules/lti-platform/helpers/context-channel';
import { ltiReleasableFields } from '#/modules/lti-platform/lti-installations-db';
import { mockLtiInstallationResponse, mockLtiResourceLinkResponse } from '#/modules/lti-platform/lti-platform-mocks';
import { ltiAudiences } from '#/modules/lti-platform/lti-resource-links-db';
import { serviceAccountStatuses } from '#/modules/service-accounts/service-accounts-db';
import {
  channelEntityTypeSchema,
  channelRefSchema,
  maxPageSizeSchema,
  orderByQuerySchema,
  organizationParamSchema,
  pageQuerySchema,
  validIdSchema,
  validNameSchema,
  validUuidSchema,
} from '#/schemas';
import { booleanTransformSchema, boundedRecord } from '#/schemas/common-schemas';
import { auditShape } from '#/schemas/entity-base';

/** Optional HTTPS info page URL for an LTI tool (section 2.2.1). */
const ltiToolPageSchema = z
  .string()
  .max(maxLength.url)
  .refine((url) => URL.canParse(url) && new URL(url).protocol === 'https:')
  .optional()
  .catch(undefined);

const customParametersSchema = boundedRecord(z.string().max(maxLength.field), 50);

const descriptionMaxLength = 2000;

/** Single LTI message configuration (Dynamic Registration 1.0, section 2.2.4). */
const ltiToolMessageSchema = z.object({
  type: z.string().max(maxLength.field),
  target_link_uri: fetchableUrlSchema.optional(),
  label: z.string().max(maxLength.field).optional(),
  icon_uri: fetchableUrlSchema.optional(),
  custom_parameters: customParametersSchema.optional(),
  placements: z.array(z.string().max(maxLength.field)).max(20).optional(),
  roles: z.array(z.string().max(maxLength.url)).max(50).optional(),
});

/** LTI tool configuration (section 2.2.2); `deployment_id` is assigned by the platform. */
const ltiToolConfigSchema = z.object({
  domain: z.string().min(1).max(maxLength.field),
  secondary_domains: z.array(z.string().min(1).max(maxLength.field)).max(20).optional(),
  target_link_uri: fetchableUrlSchema,
  custom_parameters: customParametersSchema.optional(),
  description: z.string().max(descriptionMaxLength).optional(),
  // Empty or omitted implies resource link launch support (section 2.2.3).
  messages: z.array(ltiToolMessageSchema).max(20).default([]),
  claims: z.array(z.string().max(maxLength.field)).max(50),
});

/** Top-level LTI tool info page URLs (section 2.2.1). */
const ltiToolPagesSchema = z.object({ client_uri: ltiToolPageSchema, tos_uri: ltiToolPageSchema, policy_uri: ltiToolPageSchema });

/** Stored LTI tool configuration combining tool config and top-level info page URLs. */
export type LtiToolConfig = z.infer<typeof ltiToolConfigSchema> & z.infer<typeof ltiToolPagesSchema>;

/** Array schema requiring `required` among its values (section 2.2.1). */
const includingSchema = (required: string) =>
  z
    .array(z.string().max(maxLength.field))
    .max(10)
    .refine((values) => values.includes(required));

/** LTI Dynamic Registration 1.0 request body (section 2.2); unknown fields are stripped. */
export const ltiToolRegistrationRequestSchema = z.object({
  application_type: z.literal('web'),
  grant_types: includingSchema('implicit'),
  response_types: includingSchema('id_token'),
  redirect_uris: z.array(fetchableUrlSchema).min(1).max(20),
  initiate_login_uri: fetchableUrlSchema,
  client_name: validNameSchema,
  jwks_uri: fetchableUrlSchema,
  logo_uri: fetchableUrlSchema.optional(),
  ...ltiToolPagesSchema.shape,
  token_endpoint_auth_method: z.literal('private_key_jwt'),
  id_token_signed_response_alg: z.literal('RS256').optional(),
  scope: z.string().max(maxLength.url).optional(),
  [ltiToolConfigurationMember]: ltiToolConfigSchema,
});

export type LtiToolRegistrationRequest = z.infer<typeof ltiToolRegistrationRequestSchema>;

export const startLtiToolRegistrationBodySchema = z.object({
  registrationUrl: fetchableUrlSchema.openapi({
    format: 'uri',
    description: 'LTI tool registration URL from its Dynamic Registration documentation.',
  }),
});

export const updateLtiInstallationBodySchema = z.object({
  releasedFields: z
    .array(z.enum(ltiReleasableFields))
    .max(ltiReleasableFields.length)
    .optional()
    .describe('Replaces the personal fields included in launches and member rows (must be a subset requested by the tool); empty releases none.'),
  grantedScopes: z
    .array(z.enum(accessScopes.all))
    .max(accessScopes.all.length)
    .optional()
    .describe('Replaces the access scopes granted to installation tokens (must be a subset requested by the tool); empty grants none.'),
  channelTypes: z
    .array(z.enum(ltiTabChannelTypes))
    .max(ltiTabChannelTypes.length)
    .optional()
    .describe(
      'Replaces the channel types allowed to host tabs for this tool (LTI context types and organizations). Existing tabs in removed types remain stored but cannot be opened until re-allowed.',
    ),
});

/** Partial update payload for an approved LTI installation's grants. */
export type UpdateLtiInstallationInput = z.infer<typeof updateLtiInstallationBodySchema>;

/** Path params for a single LTI installation. */
export const ltiInstallationParamSchema = organizationParamSchema.extend({ ltiInstallationId: validIdSchema });

export const ltiInstallationSchema = z
  .object({
    id: z.string().describe('Installation ID, also used as the service account ID and the LTI `deployment_id`.'),
    clientId: z.string().describe('OAuth `client_id` assigned to the LTI tool registration.'),
    name: z.string(),
    logoUri: z.string().nullable(),
    domain: z.string().describe('Self-declared tool domain label; tool URLs are not required to match it.'),
    launchOrigins: z
      .array(z.string())
      .describe('Distinct origins targeted by tool launches (login initiation, redirect, and target URIs) trusted upon approval.'),
    keySetOrigin: z.string().describe('Origin serving the tool JWKS; whoever controls keys at this origin can obtain installation tokens.'),
    description: z.string().nullable(),
    clientUri: z.string().nullable().describe('HTTPS home page URL provided by the tool, or null.'),
    tosUri: z.string().nullable().describe('HTTPS terms of service URL provided by the tool, or null.'),
    policyUri: z.string().nullable().describe('HTTPS privacy policy URL provided by the tool, or null.'),
    claims: z.array(z.string()).describe('Requested LTI claims that the platform supports releasing.'),
    requestedFields: z
      .array(z.enum(ltiReleasableFields))
      .describe('Personal fields corresponding to the requested claims that an admin can release.'),
    releasedFields: z.array(z.enum(ltiReleasableFields)),
    requestedScopes: z.array(z.enum(accessScopes.all)).describe('Supported access scopes requested by the tool during registration.'),
    grantedScopes: z
      .array(z.enum(accessScopes.all))
      .describe('Access scopes granted by an admin as the upper bound for installation tokens on placed channels.'),
    channelTypes: z.array(z.enum(ltiTabChannelTypes)).describe('Channel types where an admin allows this installation to have tabs.'),
    status: z.enum(serviceAccountStatuses).describe('`pending` until approved by an admin (or deleted on rejection), then `active` or `disabled`.'),
    approvedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string().nullable(),
    ...auditShape,
  })
  .openapi('LtiInstallation', {
    description:
      'Organization-private LTI tool installed via Dynamic Registration and backed by a service account. Awaits admin approval, starts with no released fields, scopes, or allowed channel types, and can be enabled or disabled as a service account.',
    example: mockLtiInstallationResponse(),
    'x-tags': schemaTags('data', 'lti-platform', 'cella'),
  });

/** Path params for a single LTI resource link. */
export const ltiResourceLinkParamSchema = organizationParamSchema.extend({ ltiResourceLinkId: validIdSchema });

export const listLtiInstallationsQuerySchema = pageQuerySchema.extend({ orderBy: orderByQuerySchema(['createdAt'], 'createdAt desc') });

/** Query params for an installation's LTI page tabs, defaulting to oldest first. */
export const listLtiInstallationTabsQuerySchema = pageQuerySchema.extend({ orderBy: orderByQuerySchema(['createdAt'], 'createdAt asc') });

/** Query params for a channel's LTI page tabs, in the same order. */
export const listLtiChannelTabsQuerySchema = listLtiInstallationTabsQuerySchema.extend(channelRefSchema.shape);

const ltiAudienceSchema = z
  .enum(ltiAudiences)
  .describe(
    'Who can open the tab: `members` (channel members, matching NRPS visibility) or `editors` (users who can update the channel). Restricts tab access only, not which members the tool can read.',
  );

export const ltiResourceLinkSchema = z
  .object({
    id: z.string().describe('Resource link ID, sent as `resource_link.id` in launches.'),
    channelType: channelEntityTypeSchema,
    channelId: z.string(),
    installationId: z.string().describe('LTI installation launched by this tab.'),
    title: z.string().describe('Tab display title from the LTI tool registration.'),
    enabled: z.boolean().describe('Whether the tab is enabled for launching and LTI context member access. Disabling preserves its ID.'),
    audience: ltiAudienceSchema,
    createdAt: z.string(),
    updatedAt: z.string().nullable(),
    ...auditShape,
  })
  .openapi('LtiResourceLink', {
    description:
      'An LTI tool tab placed in a channel, launching the tool in a frame under its `id` as the LTI resource link ID. Deleted with its channel or installation.',
    example: mockLtiResourceLinkResponse(),
    'x-tags': schemaTags('data', 'lti-platform', 'cella'),
  });

const ltiTabBlockReasonSchema = z
  .enum(ltiTabBlockReasons)
  .nullable()
  .describe('Error code explaining why the tab cannot be placed, enabled or opened, or null when allowed.');

/** An installation as a channel's tab, placed or available to place; a channel hosts at most one tab per installation. */
export const ltiTabSchema = ltiInstallationSchema
  .pick({ id: true, name: true, description: true, launchOrigins: true, createdAt: true, status: true })
  .extend({
    readsMembers: z
      .boolean()
      .describe(
        'Whether this tab, when enabled, lets the tool read channel members (requires member-read scope, an LTI context channel, and a null `blockReason`).',
      ),
    blockReason: ltiTabBlockReasonSchema,
    resourceLink: ltiResourceLinkSchema
      .pick({ id: true, enabled: true, audience: true })
      .nullable()
      .describe('Placed tab configuration (enabled or disabled), or null if never placed in this channel.'),
  });

/** Installation-scoped LTI tab entry linking a resource link to its channel. */
export const ltiInstallationTabSchema = ltiResourceLinkSchema
  .pick({ id: true, channelType: true, channelId: true, enabled: true, audience: true })
  .extend({
    channelName: z.string(),
    blockReason: ltiTabBlockReasonSchema,
    deletable: z.boolean().describe('Whether the caller has permission to update the channel and remove this tab.'),
  });

export const createLtiResourceLinkBodySchema = channelRefSchema.extend({
  installationId: validIdSchema.describe('Approved LTI installation ID in the organization.'),
  audience: ltiAudienceSchema.optional().describe('Who can open the tab; defaults to `members`.'),
});

export const updateLtiResourceLinkBodySchema = z.object({
  audience: ltiAudienceSchema.optional(),
  enabled: z
    .boolean()
    .optional()
    .describe('Enables or disables the tab while preserving its ID; enabling requires an active tool allowed for this channel type.'),
});

export const startLtiLaunchQuerySchema = z.object({
  preload: booleanTransformSchema.describe(
    'True to load the tab before the person opens it: the LTI tool is told, and one that knows the mark sets nothing up for them.',
  ),
});

/** Path params for an LTI context's NRPS members endpoint. */
export const ltiMembershipsParamSchema = organizationParamSchema.extend(channelRefSchema.shape);

/** Minimum NRPS list page size to keep full member reads within rate-limit bursts. */
export const minLtiMembersPage = 25;

/** NRPS membership list query params (section 2.4). */
export const listLtiMembersQuerySchema = z.object({
  role: z
    .string()
    .max(maxLength.url)
    .optional()
    .describe('Filter to members holding this LTI role (full URI or core context role short name such as `Learner`).'),
  limit: maxPageSizeSchema(pageSizeCap)
    .transform((size) => Math.max(size, minLtiMembersPage))
    .describe(
      `Requested page size hint. Defaults to ${appConfig.pageSizes.default} when omitted or 0; clamped to [${minLtiMembersPage}, ${pageSizeCap}]. Pages may contain fewer members.`,
    ),
  after: validUuidSchema.optional().describe('Cursor ID from the next link to list members sorting after this ID.'),
  rlid: z.string().max(maxLength.field).optional().describe('Unsupported; filtering members by a single resource link ID is rejected.'),
});

/** Single NRPS context member entry (section 2.2). */
const ltiMemberSchema = z.object({
  user_id: z.string().describe('User ID sent as `sub` in LTI launches.'),
  roles: z.array(z.string()).describe('LTI context roles as full URIs, matching those sent in launches for this context.'),
  status: z.literal('Active').describe('Membership status; only `Active` members are returned.'),
  name: z.string().optional().describe('Full display name, when released.'),
  given_name: z.string().optional().describe('Given name, when released and set.'),
  family_name: z.string().optional().describe('Family name, when released and set.'),
  email: z.string().optional().describe('Verified email address, when released and set.'),
  picture: z.string().optional().describe('Avatar URL, when released and set.'),
});

/** NRPS membership container list page (section 2.1). */
export const ltiMembershipContainerSchema = z.object({
  id: z.string().describe('Request URL of this membership page.'),
  context: z
    .object({ id: z.string(), label: z.string(), title: z.string() })
    .describe('LTI context matching the launch context claim (channel ID, slug, and name).'),
  members: z.array(ltiMemberSchema),
});
