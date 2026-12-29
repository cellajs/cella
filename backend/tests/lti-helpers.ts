// review:unreviewed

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
import { registerLtiPlatformOp } from '#/modules/auth/flows/lti/registration/operations/register-lti-platform';
import { connectionsTable, isLtiConnection } from '#/modules/connections/connections-db';
import { findLtiInstallationByClient } from '#/modules/lti-platform/lti-platform-queries';
import { adminRole, defaultHeaders } from './fixtures';
import { createTestOrganization } from './helpers';
import { decodeHtml, parseForm, sendLtiAuthenticationRequest } from './oauth-helpers';
import { createFactorOrgUser } from './security/helpers';
import { createAppClient, dataOf } from './test-client';

/** Requests the app in-process; the routes load at the first call, after the test file has set its config. */
export const fetchApp = async (path: string, init?: RequestInit) =>
  (await import('#/routes')).apiApp.fetch(new Request(`http://localhost${path}`, init));

/** The storage exchange a login or launch page carries in its body. */
export function pageExchange(page: string) {
  return JSON.parse(decodeHtml(/data-exchange="([^"]*)"/.exec(page)?.[1] ?? '{}')) as {
    subject: string;
    key: string;
    value?: string;
    next?: string;
    origin: string;
    target?: string;
  };
}

/** Resolves every host to the loopback address, where the test listeners respond. */
export const loopback = async () => [{ address: '127.0.0.1', family: 4 }];

/** Creates a new organization with an admin, one side of an LTI connection. */
export async function orgWithAdmin() {
  const org = await createTestOrganization();
  const admin = await createFactorOrgUser(org.id, `lti-${nanoid(8)}`, adminRole);
  const path = { organizationId: org.id };
  return { org, admin, path, headers: { ...defaultHeaders, Cookie: admin.sessionCookie } };
}

export type LtiSide = Awaited<ReturnType<typeof orgWithAdmin>>;

/** What an admin grants an installation; an unset field releases nothing and grants nothing. */
export type LtiGrants = UpdateLtiInstallationData['body'];

/** The platform side's installation id for an LTI client: the deployment id its launches name. */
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
  return dataOf(created).id;
}

interface FakeLtiTool {
  /** The domain the tool declares and every URL of its registration uses. */
  host?: string;
  jwksUri?: string;
  /** Space-separated scopes the tool asks for; none when left out. */
  scope?: string;
}

/** A Dynamic Registration request of a fake LTI tool. */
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
  const registrationToken = new URL(dataOf(started).url).searchParams.get('registration_token') ?? '';
  return fetch(`${issuer}/lti/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${registrationToken}` },
    body: JSON.stringify(request),
  });
}

export interface FakeLtiToolInstall extends FakeLtiTool {
  /** What the approval grants; null leaves the installation pending. */
  approval?: LtiGrants | null;
  /** Default true: a tab of the side's organization. */
  placed?: boolean;
}

/** Registers a fake LTI tool for the side's tenant at the issuer, approves it and places it in the organization. */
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
 * Options that reach the app as the platform in-process: the API by the app, the authorization server at `issuer`.
 * A token request carries no forwarded host, like one behind a proxy: only an assertion addressed to `issuer` passes.
 */
export function ltiPlatformOptions(issuer: string) {
  const transport: GuardedTransport = async ({ url, method, headers, body }) => {
    if (url.href.startsWith(appConfig.apiUrl))
      return (await import('#/routes')).apiApp.request(`${url.pathname}${url.search}`, { method, headers, body });
    const publicAddress = new URL(appConfig.oauthUrl);
    const forwarded: Record<string, string> = url.pathname.endsWith('/token')
      ? {}
      : { 'X-Forwarded-Host': publicAddress.host, 'X-Forwarded-Proto': publicAddress.protocol.replace(':', '') };
    return fetch(new URL(`${url.pathname}${url.search}`, issuer), { method, headers: { ...headers, ...forwarded }, body, redirect: 'manual' });
  };
  return { transport, resolve: loopback };
}

/** Registers the app as LTI tool in one tenant at the app as platform in another; the installation stays pending. */
export async function registerAppAtItself(issuer: string) {
  const call = await createAppClient();
  const toolSide = await orgWithAdmin();
  const platformSide = await orgWithAdmin();
  const link = await call(createLtiRegistrationLink, { path: toolSide.path, headers: toolSide.headers });
  const started = await call(startLtiToolRegistration, {
    path: platformSide.path,
    body: { registrationUrl: dataOf(link).url },
    headers: platformSide.headers,
  });
  const registrationUrl = new URL(dataOf(started).url);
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

/** The login initiation in a started launch's URL: the LTI tool's login URL and the params of its query. */
export function loginInitiationOf(launchUrl: string) {
  const { origin, pathname, searchParams } = new URL(launchUrl);
  return { action: `${origin}${pathname}`, fields: Object.fromEntries(searchParams) };
}

/** Plays a launch of the platform's tab in a browser signed in by `cookie`; the test keeps the platform's storage. */
export async function launchLtiTab(
  issuer: string,
  { platformSide, resourceLinkId, preload }: { platformSide: LtiSide; resourceLinkId: string; preload?: boolean },
  cookie: string,
) {
  const call = await createAppClient();
  const started = await call(startLtiLaunch, {
    path: { ...platformSide.path, ltiResourceLinkId: resourceLinkId },
    query: { preload },
    headers: { ...defaultHeaders, Cookie: cookie },
  });
  const launchUrl = dataOf(started).url;
  const initiation = loginInitiationOf(launchUrl);
  const platformOrigin = new URL(appConfig.oauthUrl).origin;
  const formPost = (fields: Record<string, string>, origin: string) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin },
    body: new URLSearchParams(fields),
  });
  const loginPage = await fetchApp(`/auth/lti/login${new URL(launchUrl).search}`);
  expect(loginPage.status).toBe(200);
  const put = pageExchange(await loginPage.text());
  const authResponse = await sendLtiAuthenticationRequest(issuer, new URL(put.next ?? '').searchParams, cookie);
  const launchHtml = await (await fetchApp('/auth/lti/launch', formPost(authResponse.fields, platformOrigin))).text();
  const get = pageExchange(launchHtml);
  const { id_token: idToken, state } = parseForm(launchHtml).fields;
  const storageValue = get.key === put.key ? (put.value ?? '') : '';
  const finished = await fetchApp('/auth/lti/finish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: appConfig.frontendUrl, 'Sec-Fetch-Site': 'same-origin' },
    body: new URLSearchParams({ id_token: idToken, state, storage_value: storageValue }),
  });
  return { initiation, loginPage, put, authResponse, get, idToken, finished };
}
