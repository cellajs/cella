import { eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import {
  approveLtiInstallation,
  createLtiRegistrationLink,
  createLtiResourceLink,
  startLtiLaunch,
  startLtiToolRegistration,
  type UpdateLtiInstallationData,
  updateLtiInstallation,
} from 'sdk';
import { appConfig } from 'shared';
import { expect } from 'vitest';
import { baseDb as db } from '#/db/db';
import type { GuardedTransport } from '#/lib/guarded-fetch';
import { ltiToolConfigurationMember } from '#/lib/lti-vocabulary';
import { registerLtiPlatformOp } from '#/modules/auth/flows/lti/operations/register-lti-platform';
import { connectionsTable, isLtiConnection } from '#/modules/connections/connections-db';
import { findLtiInstallationByClient } from '#/modules/lti-platform/lti-platform-queries';
import { adminRole, defaultHeaders } from './fixtures';
import { createTestOrganization } from './helpers';
import { decodeHtml, parseForm, sendLtiAuthenticationRequest } from './oauth-helpers';
import { createFactorOrgUser } from './security/helpers';
import { createAppClient } from './test-client';

/** A request to the app in-process. The routes load at the first call, after the test file has set its config. */
export const fetchApp = async (path: string, init?: RequestInit) =>
  (await import('#/routes')).baseApp.fetch(new Request(`http://localhost${path}`, init));

/** The storage exchange a login or launch page carries in its body. */
export const pageExchange = (page: string) => {
  const exchange: { subject: string; key: string; value?: string; next?: string; origin: string; target?: string } = JSON.parse(
    decodeHtml(/data-exchange="([^"]*)"/.exec(page)?.[1] ?? '{}'),
  );
  return exchange;
};

/** Resolves every host to the loopback address, where the test listeners answer. */
export const loopback = async () => [{ address: '127.0.0.1', family: 4 }];

/** An organization of its own with an admin, as each side of an LTI connection is. */
export async function orgWithAdmin() {
  const call = await createAppClient();
  const org = await createTestOrganization();
  const admin = await createFactorOrgUser(call, org.tenantId, org.id, `lti-${nanoid(8)}`, adminRole);
  const path = { tenantId: org.tenantId, organizationId: org.id };
  return { org, admin, path, headers: { ...defaultHeaders, Cookie: admin.sessionCookie } };
}

export type LtiSide = Awaited<ReturnType<typeof orgWithAdmin>>;

/** What an admin grants an installation: unset fields release none and grant none, and the channel types default to the organization. */
export type LtiGrants = UpdateLtiInstallationData['body'];

/** The installation a registration of the app at itself made on the platform side: the deployment its launches name. */
export const ltiInstallationIdOf = async ({ clientId }: { clientId: string }) =>
  (await findLtiInstallationByClient({ var: { db } }, { clientId }))?.account.id ?? '';

/** Approves a pending installation as the side's admin, then grants it `grants`. */
export async function approveLtiTool(side: LtiSide, installationId: string, grants: LtiGrants = {}) {
  const call = await createAppClient();
  const path = { ...side.path, ltiInstallationId: installationId };
  expect((await call(approveLtiInstallation, { path, headers: side.headers })).response.status).toBe(200);
  const body = { channelTypes: ['organization' as const], ...grants };
  expect((await call(updateLtiInstallation, { path, body, headers: side.headers })).response.status).toBe(200);
}

/** Places an approved installation as a tab of the side's organization; returns the tab's resource link id. */
export async function placeLtiTool(side: LtiSide, installationId: string) {
  const call = await createAppClient();
  const body = { channelType: 'organization' as const, channelId: side.org.id, installationId };
  const created = await call(createLtiResourceLink, { path: side.path, body, headers: side.headers });
  return (created.data as { id: string }).id;
}

interface FakeLtiTool {
  /** The domain it declares, which its addresses lie on; default `peer-review.example.com`. */
  host?: string;
  /** Default `https://<host>/jwks`. */
  jwksUri?: string;
  /** The scopes it asks for, space-separated; left out, it asks for none. */
  scope?: string;
}

/** A Dynamic Registration request of a fake LTI tool; it asks for name and email claims, and sends a custom value. */
export function fakeLtiToolRegistration({ host = 'peer-review.example.com', jwksUri = `https://${host}/jwks`, scope }: FakeLtiTool = {}) {
  return {
    application_type: 'web',
    grant_types: ['client_credentials', 'implicit'],
    response_types: ['id_token'],
    token_endpoint_auth_method: 'private_key_jwt',
    client_name: 'Peer review',
    initiate_login_uri: `https://${host}/login`,
    redirect_uris: [`https://${host}/launch`],
    jwks_uri: jwksUri,
    scope,
    [ltiToolConfigurationMember]: {
      domain: host,
      secondary_domains: ['127.0.0.1'],
      target_link_uri: `https://${host}/launch`,
      claims: ['iss', 'sub', 'name', 'email'],
      messages: [{ type: 'LtiResourceLinkRequest' }],
      custom_parameters: { round: '1' },
    },
  };
}

/** Sends a fake LTI tool's registration request to the issuer with a registration token the side's admin started. */
export async function registerFakeLtiTool(issuer: string, side: LtiSide, request = fakeLtiToolRegistration()) {
  const call = await createAppClient();
  const started = await call(startLtiToolRegistration, {
    path: side.path,
    body: { registrationUrl: `https://${request[ltiToolConfigurationMember].domain}/register` },
    headers: side.headers,
  });
  const registrationToken = new URL((started.data as { url: string }).url).searchParams.get('registration_token') ?? '';
  return fetch(`${issuer}/lti/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${registrationToken}` },
    body: JSON.stringify(request),
  });
}

export interface FakeLtiToolInstall extends FakeLtiTool {
  /** What its approval grants; null leaves it pending. */
  approval?: LtiGrants | null;
  /** Default true: a tab of the side's organization. */
  placed?: boolean;
}

/** Registers a fake LTI tool in the side's tenant at the issuer, approves it and places it in the side's organization. */
export async function installFakeLtiTool(issuer: string, side: LtiSide, { approval = {}, placed = true, ...tool }: FakeLtiToolInstall = {}) {
  const request = fakeLtiToolRegistration(tool);
  const response = await registerFakeLtiTool(issuer, side, request);
  const registered = (await response.json()) as { client_id: string; [ltiToolConfigurationMember]: { deployment_id: string } };
  const installationId = registered[ltiToolConfigurationMember].deployment_id;
  if (approval) await approveLtiTool(side, installationId, approval);
  const resourceLinkId = placed ? await placeLtiTool(side, installationId) : '';
  return { org: side, clientId: registered.client_id, installationId, resourceLinkId, redirectUri: request.redirect_uris[0] };
}

/**
 * The options a registration or a member import takes to reach the app as the platform, answered in-process: the API by
 * the app, and the authorization server by the test listener at `issuer`. Its configuration is read as if at its public
 * address. A token request arrives at the listener's own address, as behind a proxy that forwards no host: only an
 * assertion addressed to the issuer passes there.
 */
export function ltiPlatformOptions(issuer: string) {
  const transport: GuardedTransport = async ({ url, method, headers, body }) => {
    if (url.href.startsWith(appConfig.backendUrl))
      return (await import('#/routes')).baseApp.request(`${url.pathname}${url.search}`, { method, headers, body });
    const publicAddress = new URL(appConfig.oauthUrl);
    const forwarded: Record<string, string> = url.pathname.endsWith('/token')
      ? {}
      : { 'X-Forwarded-Host': publicAddress.host, 'X-Forwarded-Proto': publicAddress.protocol.replace(':', '') };
    return fetch(new URL(`${url.pathname}${url.search}`, issuer), { method, headers: { ...headers, ...forwarded }, body, redirect: 'manual' });
  };
  return { transport, resolve: loopback };
}

/**
 * One app as the platform in one tenant and the LTI tool in another, as the development seed connects them: the tool
 * side's registration link, started at the platform side and run through both halves of Dynamic Registration. Returns
 * the tool side's connection and the platform side's pending installation.
 */
export async function registerAppAtItself(issuer: string) {
  const call = await createAppClient();
  const toolSide = await orgWithAdmin();
  const platformSide = await orgWithAdmin();
  const link = await call(createLtiRegistrationLink, { path: toolSide.path, headers: toolSide.headers });
  const started = await call(startLtiToolRegistration, {
    path: platformSide.path,
    body: { registrationUrl: (link.data as { url: string }).url },
    headers: platformSide.headers,
  });
  const registrationUrl = new URL((started.data as { url: string }).url);
  const connection = await registerLtiPlatformOp(
    {
      link: registrationUrl.searchParams.get('link') ?? '',
      openid_configuration: registrationUrl.searchParams.get('openid_configuration') ?? '',
      registration_token: registrationUrl.searchParams.get('registration_token') ?? undefined,
    },
    ltiPlatformOptions(issuer),
  );
  if (!isLtiConnection(connection)) throw new Error('the registration stored no LTI connection');
  // The platform's key set lives on the test listener.
  await db
    .update(connectionsTable)
    .set({ config: { ...connection.config, jwksUri: `${issuer}/jwks` } })
    .where(eq(connectionsTable.id, connection.id));
  return { toolSide, platformSide, connection, installationId: await ltiInstallationIdOf(connection) };
}

/**
 * A launch of the platform side's tab by the person `cookie` signs in, played through both sides as the browser plays
 * it, the test keeping the platform's storage. Returns each page on the way and the finish route's answer.
 */
export async function launchLtiTab(
  issuer: string,
  { platformSide, resourceLinkId }: { platformSide: LtiSide; resourceLinkId: string },
  cookie: string,
) {
  const call = await createAppClient();
  const started = await call(startLtiLaunch, {
    path: { ...platformSide.path, ltiResourceLinkId: resourceLinkId },
    headers: { ...defaultHeaders, Cookie: cookie },
  });
  const startToken = new URL((started.data as { url: string }).url).searchParams.get('token') ?? '';
  // The platform's frame loads its login initiation page, which posts cross-site to the LTI tool's login.
  const initiation = parseForm(await (await fetchApp(`/lti-launches/~initiate-login?token=${startToken}`)).text());
  const platformOrigin = new URL(appConfig.oauthUrl).origin;
  const formPost = (fields: Record<string, string>, origin: string) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin },
    body: new URLSearchParams(fields),
  });
  const loginPage = await fetchApp('/auth/lti/login', formPost(initiation.fields, platformOrigin));
  expect(loginPage.status).toBe(200);
  const put = pageExchange(await loginPage.text());
  const answer = await sendLtiAuthenticationRequest(issuer, new URL(put.next ?? '').searchParams, cookie);
  const launchHtml = await (await fetchApp('/auth/lti/launch', formPost(answer.fields, platformOrigin))).text();
  const get = pageExchange(launchHtml);
  const { id_token: idToken, state } = parseForm(launchHtml).fields;
  // The launch page's same-origin post, with the value the platform's storage gives back for the key it asks.
  const storageValue = get.key === put.key ? (put.value ?? '') : '';
  const finished = await fetchApp('/auth/lti/finish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: appConfig.frontendUrl, 'Sec-Fetch-Site': 'same-origin' },
    body: new URLSearchParams({ id_token: idToken, state, storage_value: storageValue }),
  });
  return { initiation, loginPage, put, answer, get, idToken, finished };
}
