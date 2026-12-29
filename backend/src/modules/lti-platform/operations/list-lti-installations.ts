// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { DbContext, OrgContext, UserContext } from '#/core/context';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { ltiTabChannelTypes } from '#/modules/lti-platform/helpers/context-channel';
import { launchOrigins } from '#/modules/lti-platform/helpers/launch-message';
import { requestedFields } from '#/modules/lti-platform/helpers/platform-offer';
import { countLtiTabs, findLtiInstallations, type LtiInstallationRecord } from '#/modules/lti-platform/lti-platform-queries';
import type { listLtiInstallationsQuerySchema } from '#/modules/lti-platform/lti-platform-schema';
import { getValidChannel } from '#/permissions/get-valid-channel';

const toLtiInstallation = ({ account, installation, client }: LtiInstallationRecord) => ({
  id: account.id,
  clientId: client.id,
  name: client.name,
  logoUri: client.logoUri,
  domain: client.ltiToolConfig.domain,
  launchOrigins: launchOrigins(client),
  keySetOrigin: new URL(client.jwksUri).origin,
  description: client.ltiToolConfig.description ?? null,
  clientUri: client.ltiToolConfig.client_uri ?? null,
  tosUri: client.ltiToolConfig.tos_uri ?? null,
  policyUri: client.ltiToolConfig.policy_uri ?? null,
  claims: client.ltiToolConfig.claims,
  requestedFields: requestedFields(client.ltiToolConfig.claims),
  releasedFields: installation.releasedFields,
  requestedScopes: client.requestedScopes ?? [],
  grantedScopes: installation.grantedScopes,
  channelTypes: ltiTabChannelTypes.filter((channelType) => installation.channelTypes.includes(channelType)),
  status: account.status,
  approvedAt: installation.approvedAt,
  approvedBy: installation.approvedBy,
  // In the app only approving, disabling and enabling write a tool's account
  disabledAt: account.status === 'disabled' ? account.updatedAt : null,
  disabledBy: account.status === 'disabled' ? account.updatedBy : null,
  createdAt: installation.createdAt,
  updatedAt: installation.updatedAt,
  createdBy: installation.createdBy,
  updatedBy: installation.updatedBy,
});

/** Installations as the routes return them, each with how many tabs it has per channel type. */
export async function toLtiInstallations(ctx: DbContext, records: LtiInstallationRecord[]) {
  const counts = await countLtiTabs(ctx, { installationIds: records.map(({ account }) => account.id) });
  const installations = records.map((record) => ({
    ...toLtiInstallation(record),
    tabCounts: counts.flatMap(({ installationId, channelType, count }) => (installationId === record.account.id ? [{ channelType, count }] : [])),
  }));
  return withActorRefs(ctx, installations);
}

/** The LTI installations of the organization, for a caller who may update it. */
export async function listLtiInstallationsOp(ctx: UserContext & OrgContext, { orderBy }: z.infer<typeof listLtiInstallationsQuerySchema>) {
  await getValidChannel(ctx, ctx.var.organizationId, 'organization', 'update');
  const records = await findLtiInstallations(ctx, { organizationId: ctx.var.organizationId, direction: orderBy.direction });
  return toLtiInstallations(ctx, records);
}
