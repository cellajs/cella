// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { appConfig, type ChannelEntityType } from 'shared';
import { embeddedHandoffKey, pageHiddenHeader } from 'shared/embedded-session';
import { buildNotificationPath } from 'shared/notification-link';
import { AppError } from '#/core/app-error';
import type { DbContext, RequestContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { tenantReadById, tenantWriteById } from '#/db/tenant-transaction';
import { takeAdvisoryLock } from '#/db/utils/advisory-lock';
import type { ServiceAccountId } from '#/db/utils/ids';
import type { LtiContext } from '#/lib/lti-context';
import { ltiClaims, ltiPreloadParam } from '#/lib/lti-vocabulary';
import { createLtiContextChannel, ltiContextChannelType } from '#/lti.app';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { getAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { keepBrowserKey, setEmbeddedSession } from '#/modules/auth/core/sessions/operations/create-session';
import { issueHandoffToken, spendHandoffToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { decodeLaunchState } from '#/modules/auth/flows/lti/helpers/launch-state';
import { launchMembershipsUrl } from '#/modules/auth/flows/lti/helpers/platform-memberships';
import { findLtiContext, upsertLtiContext } from '#/modules/auth/flows/lti/lti-contexts-queries';
import type { ltiFinishFormSchema } from '#/modules/auth/flows/lti/lti-schema';
import { connectionServiceAccountId } from '#/modules/auth/flows/lti/operations/connection-service-account';
import { type LtiPerson, ltiPersonOf } from '#/modules/auth/flows/lti/operations/create-lti-account';
import { requestLtiMemberImport } from '#/modules/auth/flows/lti/operations/import-lti-members';
import {
  applyLtiRole,
  findSetUpLtiMember,
  ltiRoleIn,
  provisionLtiPerson,
  signInKnownLtiMember,
} from '#/modules/auth/flows/lti/operations/provision-lti-person';
import { findLaunchConnection, validateLtiLaunch } from '#/modules/auth/flows/lti/operations/validate-lti-launch';
import type { LtiConnection } from '#/modules/connections/connections-db';
import { findConnectionById } from '#/modules/connections/connections-queries';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { channelIdColumnsOf, type MembershipChannel } from '#/modules/memberships/helpers/membership-helpers';
import type { MembershipModel } from '#/modules/memberships/memberships-db';
import { findMembershipsByUserIdsAndChannel } from '#/modules/memberships/memberships-queries';
import { organizationMemberContext } from '#/modules/organization/operations/member-context';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import { findOrganizationById } from '#/modules/organization/organization-queries';
import { connectionServes } from '#/modules/tenants/tenant-serving';
import { type TenantModel, tenantsTable } from '#/modules/tenants/tenants-db';
import { findTenant } from '#/modules/tenants/tenants-queries';
import { findUserById } from '#/modules/user/user-queries';
import { isChannelOrAncestorArchived } from '#/permissions/archive';
import { hashToken } from '#/utils/hash-token';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

const dbCtx = { var: { db: baseDb } };

/** What creating a context's channel takes: the context, the channel's type and the writer recorded as its creator. */
interface ContextSetup {
  create: LtiContext;
  channelType: ChannelEntityType;
  createdBy: ServiceAccountId;
}

/** The context's existing channel, or the setup of the channel this launch creates. */
type ContextPlan = { channel: MembershipChannel } | ContextSetup;

/**
 * The creator a context's channel records: the connection's service account, never the person of the launch.
 * Any role sets a context up, and a creator holds what `'own'` grants on the channel.
 * @throws AppError 401 `lti_platform_unknown` once the connection is gone.
 */
const contextChannelCreator = async (connection: LtiConnection) => {
  const serviceAccountId = await connectionServiceAccountId(dbCtx, connection);
  if (!serviceAccountId) throw new AppError(401, 'lti_platform_unknown', 'warn', { meta: { connectionId: connection.id } });
  return serviceAccountId;
};

/** Resolves the channel linked to a context row, even when another registration of the platform launched it first. */
const storedLtiContextChannel = async (ctx: DbContext, { connection, context }: { connection: LtiConnection; context: LtiContext }) => {
  const row = await findLtiContext(ctx, { organizationId: connection.organizationId, issuer: connection.issuer, contextId: context.id });
  return row && (await resolveEntity(ctx, { entityType: row.channelType, identifier: row.channelId, organizationId: connection.organizationId }));
};

/** The frontend resolves `/embed` before a channel's link path to the channel's embedded page. */
const embeddedPageUrl = (channel: MembershipChannel) =>
  `${appConfig.frontendUrl}/embed${buildNotificationPath({
    organizationId: channelIdColumnsOf(channel).organizationId,
    channelId: channel.id,
    channelType: channel.entityType,
  })}`;

interface LaunchFacts {
  connection: LtiConnection;
  organization: OrganizationModel;
  person: LtiPerson;
  signedInAt: string;
}

interface ContextEntry {
  context: LtiContext;
  plan: ContextPlan;
  role: MembershipModel['role'];
}

interface EnterLtiContextOpts extends LaunchFacts {
  /** The connection's tenant: its user quota bounds new members, and a created channel counts against its quotas. */
  tenant: TenantModel;
  /** The trusted NRPS membership URL from the launch (`launchMembershipsUrl`). */
  membershipsUrl: string | undefined;
  entry: ContextEntry;
}

interface CreateContextChannelOpts extends Pick<EnterLtiContextOpts, 'connection' | 'organization' | 'tenant'> {
  /** The launch's person, whose account this transaction may have created. */
  userId: string;
  setup: ContextSetup;
}

/**
 * Creates a context's channel inside the organization, or takes the one another first launch of the context created
 * meanwhile: first launches of one context, such as a class opening it at once, take turns.
 * @returns The channel, and whether this launch created it.
 * @throws AppError 403 `restrict_by_app` when the tenant holds as many channels of the type as its quota allows, 409
 *   `write_conflict` when that other launch gave the context a channel of another type.
 */
const createContextChannel = async (txCtx: DbContext, { connection, organization, tenant, userId, setup }: CreateContextChannelOpts) => {
  const { create: context, channelType, createdBy } = setup;
  await takeAdvisoryLock(txCtx, ['lti-context', connection.organizationId, connection.issuer, context.id].join(':'));
  const stored = await storedLtiContextChannel(txCtx, { connection, context });
  if (stored?.entityType === channelType) return { channel: stored, created: false };
  if (stored) throw new AppError(409, 'write_conflict', 'warn', { meta: { contextId: context.id } });

  const user = await findUserById(txCtx, { id: userId });
  if (!user) throw new AppError(500, 'server_error', 'error', { meta: { reason: 'lti_person_not_found', userId } });
  const memberCtx = await organizationMemberContext(txCtx, { user, tenant, organization });
  return { channel: await createLtiContextChannel(memberCtx, { organization, context, channelType, createdBy }), created: true };
};

/**
 * Provisions the launch's person into the context's channel, created now where the plan says so, and applies their role.
 * @throws AppError 403 `lti_member_limit_reached`, 403 `restrict_by_app`, 403 `channel_archived`, 409 `write_conflict`; see `finishLtiLaunchOp`.
 */
const enterLtiContext = async (
  txCtx: DbContext,
  { connection, organization, tenant, person, signedInAt, membershipsUrl, entry }: EnterLtiContextOpts,
) => {
  const { context, plan, role } = entry;
  const provisioning = { via: 'launch', signedInAt } as const;
  const memberQuota = tenant.restrictions.quotas.user;
  const provisioned = await provisionLtiPerson(txCtx, { connection, organization, memberQuota, person, provisioning });
  if (!provisioned) throw new AppError(403, 'lti_member_limit_reached', 'warn', { meta: { connectionId: connection.id } });
  const { userId, seat } = provisioned;
  const { channel, created } =
    'channel' in plan
      ? { channel: plan.channel, created: false }
      : await createContextChannel(txCtx, { connection, organization, tenant, userId, setup: plan });

  const { id: contextId, label, title } = context;
  const contextRow = await upsertLtiContext(txCtx, {
    values: {
      ...channelIdColumnsOf(channel),
      organizationId: connection.organizationId,
      issuer: connection.issuer,
      connectionId: connection.id,
      contextId,
      label,
      title,
      channelType: channel.entityType,
      channelId: channel.id,
      membershipsUrl,
    },
    by: userId,
  });
  // The context's row keeps another channel or belongs to another connection: the created channel would be orphaned.
  if (created && contextRow?.channelId !== channel.id) throw new AppError(409, 'write_conflict', 'warn', { meta: { contextId } });

  // A member of an archived channel, or of one below it, keeps the role they hold.
  if (await isChannelOrAncestorArchived(txCtx, channel)) {
    const [membership] = await findMembershipsByUserIdsAndChannel(txCtx, { userIds: [userId], channelId: channel.id });
    if (!membership) throw new AppError(403, 'channel_archived', 'warn', { entityType: channel.entityType });
  } else {
    // A context row another registration of the platform holds still records the memberships this launch gives.
    const heldRow = contextRow ?? (await findLtiContext(txCtx, { organizationId: connection.organizationId, issuer: connection.issuer, contextId }));
    if (!heldRow) throw new AppError(409, 'write_conflict', 'warn', { meta: { contextId } });
    await applyLtiRole(txCtx, { organization, contextId: heldRow.id, channel, userId, seat, role, provisioning });
  }
  return { userId, channel, contextRow };
};

/**
 * Signs in the person of a launch without a context when the tenant knows them as a member.
 * @throws AppError 403 `lti_launch_no_context` for anyone else, with nothing written.
 */
const enterWithoutContext = async (txCtx: DbContext, facts: LaunchFacts) => {
  const userId = await signInKnownLtiMember(txCtx, facts);
  if (!userId) throw new AppError(403, 'lti_launch_no_context', 'info', { meta: { connectionId: facts.connection.id } });
  return { userId, channel: facts.organization, contextRow: undefined };
};

/**
 * Signs in the person of a launch that comes before they open the tab, in a read-only transaction: it sets nothing up.
 * @param channel - The context's channel, or the organization for a launch without a context; undefined before a first launch.
 * @throws AppError 403 `lti_launch_not_set_up` where opening the tab would create or change something.
 */
const enterAhead = async (
  txCtx: DbContext,
  { channel, role, ...facts }: Omit<LaunchFacts, 'signedInAt'> & { channel: MembershipChannel | undefined; role: ContextEntry['role'] | undefined },
) => {
  const userId = channel && (await findSetUpLtiMember(txCtx, { ...facts, channel, role }));
  if (!userId) throw new AppError(403, 'lti_launch_not_set_up', 'info', { meta: { connectionId: facts.connection.id } });
  return { userId, channel, contextRow: undefined };
};

/**
 * Finishes an LTI launch and hands the frame a one-use code for its embedded session.
 * The launch is the proof: the embedded session starts with no MFA challenge.
 * @returns The channel's embedded page to redirect to, with the code for `redeemLtiHandoffOp` in its fragment.
 * @throws AppError 403 `lti_launch_cross_site` for a request the browser does not mark same-origin, 401
 *   `lti_launch_invalid` for a form whose state does not decode or that lacks a field, 404 `not_found` when the
 *   connection's tenant or its organization is missing, 403 `lti_launch_no_context` for a launch without a context
 *   by a person the tenant does not know as a member, 403 `lti_launch_no_roles` for a person `ltiContextRole` maps to
 *   no role, 403 `channel_archived` for a person the launch would add to a channel archived or below an archived one,
 *   403 `lti_member_limit_reached` for a person who needs a seat while none is left, 403 `restrict_by_app` for a context whose
 *   channel would pass the tenant's quota of its type, 401 `lti_platform_unknown` when the connection is deleted during
 *   the launch, 409 `write_conflict` when another launch gave the context another channel, 403 `lti_launch_not_set_up`
 *   for a preload that would set something up, and what
 *   `findLaunchConnection` and `validateLtiLaunch` throw.
 */
export async function finishLtiLaunchOp(ctx: RequestContext, form: z.infer<typeof ltiFinishFormSchema>): Promise<string> {
  if (ctx.req.header('Sec-Fetch-Site') !== 'same-origin') throw new AppError(403, 'lti_launch_cross_site', 'warn');
  const state = decodeLaunchState(form.state);
  const { id_token: token, storage_value: storageValue } = form;
  if (!state || !token || !storageValue) throw new AppError(401, 'lti_launch_invalid', 'warn', { meta: { rule: 'form' } });

  const connection = await findLaunchConnection(token);
  const { launch, claims } = await validateLtiLaunch({ token, connection, state, storageValue });

  const [organization, tenant] = await Promise.all([
    findOrganizationById(dbCtx, { id: connection.organizationId }),
    findTenant(dbCtx, { where: eq(tenantsTable.id, connection.organizationId) }),
  ]);
  if (!organization || !tenant) throw new AppError(404, 'not_found', 'warn', { entityType: 'organization' });

  const ltiRoles = launch[ltiClaims.roles];
  const contextClaim = launch[ltiClaims.context];
  const context = contextClaim && { id: contextClaim.id, label: contextClaim.label, title: contextClaim.title, types: contextClaim.type ?? [] };
  // A stored channel wins over `ltiContextChannelType`, and a null type counts as a launch without a context.
  const stored = context && (await storedLtiContextChannel(dbCtx, { connection, context }));
  const channelType = stored ? stored.entityType : context ? ltiContextChannelType(context) : null;
  // Run these rejections before creating any account: a rejected launch writes nothing.
  let entry: ContextEntry | undefined;
  if (context && channelType) {
    const role = ltiRoleIn(channelType, { ltiRoles, connection });
    if (!role) throw new AppError(403, 'lti_launch_no_roles', 'info', { meta: { connectionId: connection.id } });
    // The verified launch of an active connection sets an unknown context up, whatever the person's role.
    const existing = stored ?? (channelType === 'organization' ? organization : undefined);
    const plan: ContextPlan = existing ? { channel: existing } : { create: context, channelType, createdBy: await contextChannelCreator(connection) };
    entry = { context, plan, role };
  }
  const person = ltiPersonOf(launch.sub, launch);

  const preload = !!launch[ltiClaims.custom]?.[ltiPreloadParam];
  const { userId, channel, contextRow } = preload
    ? await tenantReadById(connection.organizationId, (tx) =>
        enterAhead({ var: { db: tx } }, { connection, organization, person, channel: entry ? stored : organization, role: entry?.role }),
      )
    : await tenantWriteById(connection.organizationId, async (tx) => {
        const txCtx = { var: { db: tx } };
        const facts = { connection, organization, person, signedInAt: getIsoDate() };
        return entry
          ? enterLtiContext(txCtx, { ...facts, tenant, membershipsUrl: launchMembershipsUrl(claims), entry })
          : enterWithoutContext(txCtx, facts);
      });
  invalidateCache.user(userId);
  if (contextRow) void requestLtiMemberImport(contextRow);

  const browserKeyHash = hashToken(keepBrowserKey(ctx));
  const handoff = await issueHandoffToken(dbCtx, {
    kind: 'lti-handoff',
    organizationId: connection.organizationId,
    userId,
    connectionId: connection.id,
    browserKeyHash,
  });

  log.info('LTI launch', { connectionId: connection.id, channelType: channel.entityType, channelId: channel.id, context: !!entry, preload });
  // The fragment reaches no server and no Referer, and the page takes it out of its URL at once.
  return `${embeddedPageUrl(channel)}#${new URLSearchParams({ [embeddedHandoffKey]: handoff.rawToken })}`;
}

/**
 * Redeems a launch's `lti-handoff` token for an embedded session, once and only with the browser key it was bound to.
 * @throws AppError 401 `lti-handoff_not_found` without the browser key, for a spent, foreign or orphaned hand-over,
 *   or while the connection does not serve; 401 `lti-handoff_expired`; 403 `system_access_forbidden` like any sign-in.
 */
export async function redeemLtiHandoffOp(ctx: RequestContext, code: string): Promise<string> {
  const browserKey = getAuthCookie(ctx, 'embedded-browser-key');
  if (!browserKey) throw new AppError(401, 'lti-handoff_not_found', 'warn');
  const handoff = await spendHandoffToken(dbCtx, { kind: 'lti-handoff', rawToken: code, browserKeyHash: hashToken(browserKey) });
  const [connection, user] = await Promise.all([
    handoff.connectionId ? findConnectionById(dbCtx, { id: handoff.connectionId }) : undefined,
    handoff.userId ? findUserById(dbCtx, { id: handoff.userId }) : undefined,
  ]);
  if (!connection || !(await connectionServes(connection)) || !user)
    throw new AppError(401, 'lti-handoff_not_found', 'warn', { meta: { tokenId: handoff.id } });
  // The page says whether the person has opened it: a sign-in ahead of that is recorded as one
  return setEmbeddedSession(ctx, user, { connectionId: connection.id, browserKey, preload: !!ctx.req.header(pageHiddenHeader) });
}
