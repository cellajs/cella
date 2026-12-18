// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { appConfig, type ChannelEntityType, checkAccess, hierarchy, rowToCheckFrom } from 'shared';
import { embeddedHandoffKey } from 'shared/embedded-session';
import { buildNotificationPath } from 'shared/notification-link';
import { generateId } from 'shared/utils/entity-id';
import type { DbContext, RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { tenantWriteById } from '#/db/tenant-transaction';
import { ltiClaims } from '#/lib/lti-vocabulary';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { getAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { keepBrowserKey, setEmbeddedSession } from '#/modules/auth/core/sessions/operations/create-session';
import { issueHandoffToken, spendHandoffToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { decodeLaunchState } from '#/modules/auth/flows/lti/helpers/launch-state';
import { launchMembershipsUrl } from '#/modules/auth/flows/lti/helpers/platform-memberships';
import { createLtiContextChannel, type LtiContext, ltiContextChannelType } from '#/modules/auth/flows/lti/lti-context-channel.app';
import { findLtiContext, upsertLtiContext } from '#/modules/auth/flows/lti/lti-contexts-queries';
import type { ltiFinishFormSchema } from '#/modules/auth/flows/lti/lti-schema';
import type { LtiPerson } from '#/modules/auth/flows/lti/operations/create-lti-account';
import { requestLtiMemberImport } from '#/modules/auth/flows/lti/operations/import-lti-members';
import { applyLtiRole, ltiRoleIn, provisionLtiPerson, signInKnownLtiMember } from '#/modules/auth/flows/lti/operations/provision-lti-person';
import { findLaunchConnection, validateLtiLaunch } from '#/modules/auth/flows/lti/operations/validate-lti-launch';
import type { LtiConnection } from '#/modules/connections/connections-db';
import { findConnectionById } from '#/modules/connections/connections-queries';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { channelIdColumnsOf, type MembershipChannel } from '#/modules/memberships/helpers/membership-helpers';
import type { MembershipModel } from '#/modules/memberships/memberships-db';
import { findMembershipsByUserIdsAndChannel } from '#/modules/memberships/memberships-queries';
import { organizationMemberContext } from '#/modules/organization/operations/member-context';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import { findOrganizationByTenant } from '#/modules/organization/organization-queries';
import { connectionServes } from '#/modules/tenants/tenant-serving';
import { type TenantModel, tenantsTable } from '#/modules/tenants/tenants-db';
import { findTenant } from '#/modules/tenants/tenants-queries';
import { findUserById } from '#/modules/user/user-queries';
import { accessFrom, membershipActorVars } from '#/permissions/access';
import { archiveClosesJoin } from '#/permissions/archive';
import { hashToken } from '#/utils/hash-token';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

const dbCtx = { var: { db: baseDb } };

/**
 * Whether `role` sets up a context of `channelType`: creates its channel and starts its member import.
 * The engine judges the role alone: a grant from a channel above or through a row condition does not count.
 */
export const setsUpLtiContext = (organizationId: string, channelType: ChannelEntityType, role: MembershipModel['role']) => {
  const channelId = generateId();
  const ancestors = Object.fromEntries(hierarchy.getOrderedAncestors(channelType).map((type) => [appConfig.entityIdColumnKeys[type], null]));
  const row = rowToCheckFrom(channelType, { ...ancestors, organizationId }, { id: channelId });
  // The person may have no account yet: a fresh id stands in, and no row condition reads it.
  const access = accessFrom({ var: membershipActorVars(generateId(), [{ channelType, channelId, organizationId, role }]) });
  return checkAccess(access, 'update', row).allowed;
};

/** The context's existing channel, or the context and type of the channel this launch creates. */
type ContextPlan = { channel: MembershipChannel } | { create: LtiContext; channelType: ChannelEntityType };

/** The channel a context's row names, also when another registration of the platform launched the context first. */
const storedLtiContextChannel = async (ctx: DbContext, { connection, context }: { connection: LtiConnection; context: LtiContext }) => {
  const row = await findLtiContext(ctx, { tenantId: connection.tenantId, issuer: connection.issuer, contextId: context.id });
  return row && (await resolveEntity(ctx, { entityType: row.channelType, identifier: row.channelId, tenantId: connection.tenantId }));
};

/** The frontend resolves `/embed` before a channel's link path to the channel's embedded page. */
const embeddedPageUrl = (channel: MembershipChannel) =>
  `${appConfig.frontendUrl}/embed${buildNotificationPath({
    tenantId: channel.tenantId,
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
  /** The membership address the launch names, when the app trusts it (`launchMembershipsUrl`). */
  membershipsUrl: string | undefined;
  entry: ContextEntry;
}

interface CreateContextChannelOpts extends Pick<EnterLtiContextOpts, 'organization' | 'tenant'> {
  /** The launch's person, whose account this transaction may have created. */
  userId: string;
  context: LtiContext;
  channelType: ChannelEntityType;
}

/**
 * Creates a context's channel as the launch's person, inside their organization.
 * @throws AppError 403 `restrict_by_app` when the tenant holds as many channels of the type as its quota allows.
 */
const createContextChannel = async (txCtx: DbContext, { organization, tenant, userId, context, channelType }: CreateContextChannelOpts) => {
  const user = await findUserById(txCtx, { id: userId });
  if (!user) throw new AppError(500, 'server_error', 'error', { meta: { reason: 'lti_person_not_found', userId } });
  const memberCtx = await organizationMemberContext(txCtx, { user, tenant, organization });
  return createLtiContextChannel(memberCtx, { organization, context, channelType, createdBy: userId });
};

/**
 * Provisions the launch's person into the context's channel, created now where the plan says so, and applies their role.
 * @throws AppError 403 `lti_member_limit`, 403 `restrict_by_app`, 403 `channel_archived`, 409 `write_conflict`; see `finishLtiLaunchOp`.
 */
const enterLtiContext = async (
  txCtx: DbContext,
  { connection, organization, tenant, person, signedInAt, membershipsUrl, entry }: EnterLtiContextOpts,
) => {
  const { context, plan, role } = entry;
  const provisioning = { via: 'launch', signedInAt } as const;
  const memberQuota = tenant.restrictions.quotas.user;
  const provisioned = await provisionLtiPerson(txCtx, { connection, organization, memberQuota, person, provisioning });
  if (!provisioned) throw new AppError(403, 'lti_member_limit', 'warn', { meta: { connectionId: connection.id } });
  const { userId, seat } = provisioned;
  const channel =
    'channel' in plan
      ? plan.channel
      : await createContextChannel(txCtx, { organization, tenant, userId, context: plan.create, channelType: plan.channelType });

  const { id: contextId, label, title } = context;
  const contextRow = await upsertLtiContext(txCtx, {
    values: {
      ...channelIdColumnsOf(channel),
      tenantId: connection.tenantId,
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
  // Another launch of the same context created its channel at the same moment: this one rolls back.
  if ('create' in plan && contextRow?.channelId !== channel.id) throw new AppError(409, 'write_conflict', 'warn', { meta: { contextId } });

  // A member of an archived channel, or of one below it, keeps the role they hold.
  if (await archiveClosesJoin(txCtx, channel)) {
    const [membership] = await findMembershipsByUserIdsAndChannel(txCtx, { userIds: [userId], channelId: channel.id });
    if (!membership) throw new AppError(403, 'channel_archived', 'warn', { entityType: channel.entityType });
  } else {
    // A context row another registration of the platform holds still records the memberships this launch gives.
    const heldRow = contextRow ?? (await findLtiContext(txCtx, { tenantId: connection.tenantId, issuer: connection.issuer, contextId }));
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
 * Finishes an LTI launch and hands the frame a one-use code for its embedded session.
 * The launch is the proof: the embedded session starts with no MFA challenge.
 * @returns The channel's embedded page to redirect to, with the code for `redeemLtiHandoffOp` in its fragment.
 * @throws AppError 403 `lti_launch_cross_site` for a request the browser does not mark same-origin, 401
 *   `lti_launch_invalid` for a form whose state does not decode or that lacks a field, 404 `not_found` when the
 *   connection's tenant or its organization is missing, 403 `lti_launch_no_context` for a launch without a context
 *   by a person the tenant does not know as a member, 403 `lti_launch_no_roles` for a person `ltiContextRole` maps to
 *   no role, 403 `channel_archived` for a person the launch would add to a channel archived or below an archived one,
 *   403 `lti_member_limit` for a person who needs a seat while none is left, 403 `restrict_by_app` for a context whose
 *   channel would pass the tenant's quota of its type, 409 `lti_context_not_set_up` for a person
 *   whose role does not set up a context that has no channel yet, 409 `write_conflict` when another launch created
 *   the context's channel concurrently, and what `findLaunchConnection` and `validateLtiLaunch` throw.
 */
export async function finishLtiLaunchOp(ctx: RequestContext, form: z.infer<typeof ltiFinishFormSchema>): Promise<string> {
  if (ctx.req.header('Sec-Fetch-Site') !== 'same-origin') throw new AppError(403, 'lti_launch_cross_site', 'warn');
  const state = decodeLaunchState(form.state);
  const { id_token: token, storage_value: storageValue } = form;
  if (!state || !token || !storageValue) throw new AppError(401, 'lti_launch_invalid', 'warn', { meta: { rule: 'form' } });

  const { connection, header, claims } = await findLaunchConnection(token);
  const launch = await validateLtiLaunch({ token, header, claims, connection, state, storageValue });

  const [organization, tenant] = await Promise.all([
    findOrganizationByTenant(dbCtx, { tenantId: connection.tenantId }),
    findTenant(dbCtx, { where: eq(tenantsTable.id, connection.tenantId) }),
  ]);
  if (!organization || !tenant) throw new AppError(404, 'not_found', 'warn', { entityType: 'organization' });

  const ltiRoles = launch[ltiClaims.roles];
  const contextClaim = launch[ltiClaims.context];
  const context = contextClaim && { id: contextClaim.id, label: contextClaim.label, title: contextClaim.title, types: contextClaim.type ?? [] };
  // A stored channel wins over `ltiContextChannelType`, and a null type counts as a launch without a context.
  const stored = context && (await storedLtiContextChannel(dbCtx, { connection, context }));
  const channelType = stored ? stored.entityType : context ? ltiContextChannelType(context) : null;
  // The refusals below run before any account exists: a refused person leaves nothing behind.
  let entry: ContextEntry | undefined;
  let setsUp = false;
  if (context && channelType) {
    const role = ltiRoleIn(channelType, { ltiRoles, connection });
    setsUp = !!role && setsUpLtiContext(organization.id, channelType, role);
    const existing = stored ?? (channelType === 'organization' ? organization : undefined);
    if (!existing && !setsUp)
      throw new AppError(409, 'lti_context_not_set_up', 'info', { meta: { connectionId: connection.id, contextId: context.id } });
    const plan: ContextPlan = existing ? { channel: existing } : { create: context, channelType };
    if (!role) throw new AppError(403, 'lti_launch_no_roles', 'info', { meta: { connectionId: connection.id } });
    entry = { context, plan, role };
  }
  const { sub, name, given_name: givenName, family_name: familyName, email } = launch;
  const person = { sub, name, givenName, familyName, email };

  const { userId, channel, contextRow } = await tenantWriteById(connection.tenantId, async (tx) => {
    const txCtx = { var: { db: tx } };
    const facts = { connection, organization, person, signedInAt: getIsoDate() };
    return entry
      ? enterLtiContext(txCtx, { ...facts, tenant, membershipsUrl: launchMembershipsUrl(claims), entry })
      : enterWithoutContext(txCtx, facts);
  });
  invalidateCache.user(userId);
  if (contextRow && setsUp) void requestLtiMemberImport(contextRow);

  const browserKeyHash = hashToken(keepBrowserKey(ctx));
  const handoff = await issueHandoffToken(dbCtx, {
    kind: 'lti-handoff',
    tenantId: connection.tenantId,
    userId,
    connectionId: connection.id,
    browserKeyHash,
  });

  log.info('LTI launch', { connectionId: connection.id, channelType: channel.entityType, channelId: channel.id, context: !!entry });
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
  return setEmbeddedSession(ctx, user, { connectionId: connection.id, browserKey });
}
