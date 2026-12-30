// review:unreviewed

import { createHash } from 'node:crypto';
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import pc from 'picocolors';
import { appConfig, type ChannelEntityType, hierarchy, isAuthMethodEnabled } from 'shared';
import { getSeedDb } from '#/db/db';
import { ltiNrps } from '#/lib/lti-vocabulary';
import { scriptUuidPrefix } from '#/mocks';
import { generateConnectionKey } from '#/modules/auth/flows/lti/connections/helpers/connection-key';
import { ltiKeySetUrl, ltiLaunchUrl, ltiLoginUrl } from '#/modules/auth/flows/lti/lti-urls';
import { connectionsTable } from '#/modules/connections/connections-db';
import { insertConnection } from '#/modules/connections/connections-queries';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { holdsLtiTabs } from '#/modules/lti-platform/helpers/context-channel';
import { ltiIssuerUrl } from '#/modules/lti-platform/helpers/platform-offer';
import {
  approveLtiInstallation,
  insertLtiResourceLink,
  insertLtiToolRegistration,
  updateLtiInstallation,
} from '#/modules/lti-platform/lti-platform-queries';
import { channelIdColumnsOf } from '#/modules/memberships/helpers/membership-helpers';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { oauthClientsTable } from '#/modules/oauth-server/oauth-clients-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { slugFromName } from '#/utils/slug';
import { checkMark } from '#/utils/spinner';
import { defaultAdminUser } from '../fixtures';
import type { SeedScript } from '../types';
import { ltiPlatforms, ltiTools } from './seeds.app';

const db = getSeedDb();
const dbCtx = { var: { db } };
const createdBy = defaultAdminUser.id;

/** A Cella app at the other end of a seeded LTI connection, or this app itself. */
export interface LtiPlatformSeed {
  /** Where the app runs in its main checkout, such as `http://localhost:3004`. */
  origin: string;
  name: string;
}

/** An LTI tool this app installs as platform; its `name` is the label of its tabs. */
export interface LtiToolSeed extends LtiPlatformSeed {
  /** Gives a tab to each channel of this type the seed admin is a member of; `ltiContextTypes` decides which types hold tabs. */
  channelType: ChannelEntityType;
}

/**
 * Connects this app over LTI to the apps in `ltiTools` and `ltiPlatforms`. Each app writes its own half of a connection,
 * under ids both derive from the two origins: neither has to run during the seed, and either can be seeded again alone.
 */
export async function ltiSeed() {
  // The admin's first organization is the platform and the second the LTI tool: an app connected to itself needs both
  const [platformSide, toolSide] = await findAdminOrganizationIds();
  if (!platformSide || !toolSide) return console.warn('Fewer than two organizations the admin administers → skip seeding LTI connections');

  if (appConfig.has.ltiPlatform) for (const tool of ltiTools) await installLtiTool(platformSide, tool);
  if (isAuthMethodEnabled('lti')) for (const platform of ltiPlatforms) await connectLtiPlatform(toolSide, platform);
}

async function findAdminOrganizationIds() {
  const rows = await db
    .select({ id: organizationsTable.id })
    .from(membershipsTable)
    .innerJoin(organizationsTable, eq(organizationsTable.id, membershipsTable.channelId))
    .where(
      and(
        eq(membershipsTable.userId, defaultAdminUser.id),
        eq(membershipsTable.channelType, 'organization'),
        eq(membershipsTable.role, hierarchy.getMostPrivilegedRole('organization')),
        // The organization seed leaves the admin's first organization a draft, which `pnpm cella pentest` never targets
        isNotNull(organizationsTable.publishedAt),
      ),
    )
    .orderBy(asc(membershipsTable.displayOrder))
    .limit(2);
  return rows.map(({ id }) => id);
}

/** The platform's half: what the tool's registration, an admin's approval and one enabled tab per channel store. */
async function installLtiTool(organizationId: string, { name, channelType, ...app }: LtiToolSeed) {
  if (!holdsLtiTabs(channelType)) throw new Error(`ltiTools: "${name}" asks for tabs on a ${channelType}, which ltiContextTypes gives none`);
  const tool = localOrigin(app.origin);
  const initiateLoginUri = urlAt(tool, ltiLoginUrl());
  const installed = await db.$count(oauthClientsTable, eq(oauthClientsTable.initiateLoginUri, initiateLoginUri));
  if (installed) return console.info(`LTI tool ${pc.bold(name)} is installed → skip`);

  const { clientId, connectionId } = connectionIds({ platform: appConfig.origin, tool });
  const launchUrl = urlAt(tool, ltiLaunchUrl());
  const memberships = await db
    .select({ channelId: membershipsTable.channelId })
    .from(membershipsTable)
    .where(
      and(
        eq(membershipsTable.userId, defaultAdminUser.id),
        eq(membershipsTable.organizationId, organizationId),
        eq(membershipsTable.channelType, channelType),
      ),
    );

  await db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const { id: installationId } = await insertLtiToolRegistration(txCtx, {
      client: {
        id: clientId,
        organizationId,
        name,
        redirectUris: [launchUrl],
        logoUri: `${tool}/favicon.svg`,
        jwksUri: urlAt(tool, ltiKeySetUrl(connectionId)),
        initiateLoginUri,
        ltiToolConfig: {
          domain: new URL(tool).host,
          target_link_uri: launchUrl,
          messages: [{ type: 'LtiResourceLinkRequest' }],
          claims: ['iss', 'sub', 'name', 'given_name', 'family_name'],
        },
        requestedScopes: [ltiNrps.accessScope],
        createdBy,
      },
    });
    await approveLtiInstallation(txCtx, { id: installationId, organizationId, by: createdBy });
    const grants = { releasedFields: ['name' as const], grantedScopes: [ltiNrps.accessScope], channelTypes: [channelType] };
    await updateLtiInstallation(txCtx, { id: installationId, ...grants, by: createdBy });
    for (const { channelId } of memberships) {
      const channel = await resolveEntity(txCtx, { entityType: channelType, identifier: channelId, organizationId });
      if (!channel) throw new Error(`The seed admin's ${channelType} ${channelId} does not exist`);
      await insertLtiResourceLink(txCtx, { values: { ...channelIdColumnsOf(channel), channelType, channelId, installationId, createdBy } });
    }
  });
  console.info(`${checkMark} LTI tool ${pc.bold(name)} at ${tool}: a tab on ${memberships.length} ${channelType} page(s)`);
}

/** The LTI tool's half: what this app's registration at the platform stores. */
async function connectLtiPlatform(organizationId: string, { name, ...app }: LtiPlatformSeed) {
  const platform = localOrigin(app.origin);
  const issuer = urlAt(platform, appConfig.oauthUrl);
  const connected = await db.$count(connectionsTable, eq(connectionsTable.issuer, issuer));
  if (connected) return console.info(`LTI platform ${pc.bold(name)} is connected → skip`);

  const { clientId, connectionId } = connectionIds({ platform, tool: appConfig.origin });
  await insertConnection(dbCtx, {
    values: {
      id: connectionId,
      organizationId,
      kind: 'lti',
      issuer,
      clientId,
      name,
      status: 'active',
      config: {
        authorizationEndpoint: urlAt(platform, ltiIssuerUrl('authorization')),
        tokenEndpoint: `${issuer}/token`,
        authorizationServer: issuer,
        jwksUri: `${issuer}/jwks`,
        productFamilyCode: slugFromName(name),
        version: 'seed',
      },
      privateJwk: await generateConnectionKey(connectionId),
      createdBy,
    },
  });
  console.info(`${checkMark} LTI platform ${pc.bold(name)} at ${platform}: its launches open this app`);
}

/** An app's origin beside this checkout: another app on localhost runs at the same `DEV_PORT_OFFSET`, as two testbeds do. */
function localOrigin(origin: string) {
  if (origin === appConfig.origin) return origin;
  const url = new URL(origin);
  if (url.hostname === 'localhost') url.port = String(Number(url.port) + appConfig.devPortOffset);
  return url.origin;
}

/** One of this app's URLs at another Cella app, which serves the same paths. */
const urlAt = (origin: string, url: string) => `${origin}${new URL(url).pathname}`;

/** The ids both halves of a connection share: the platform's client id for the tool, and the tool's connection id in its key set URL. */
function connectionIds({ platform, tool }: { platform: string; tool: string }) {
  const seededUuid = (part: string) => {
    const hash = createHash('sha256').update(`${part} ${platform} ${tool}`).digest('hex');
    return `${scriptUuidPrefix}-${hash.slice(0, 4)}-8${hash.slice(4, 7)}-8${hash.slice(7, 10)}-${hash.slice(10, 22)}`;
  };
  return { clientId: seededUuid('client'), connectionId: seededUuid('connection') };
}

export const seedConfig: SeedScript = { name: 'lti', run: ltiSeed };
