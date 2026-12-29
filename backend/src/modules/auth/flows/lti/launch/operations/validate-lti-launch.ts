// review:unreviewed

import { z } from '@hono/zod-openapi';
import { type CompactJWSHeaderParameters, decodeJwt, decodeProtectedHeader, type JWTPayload } from 'jose';
import { appConfig } from 'shared';
import { AppError, type ErrorKey } from '#/core/app-error';
import { baseDb } from '#/db/db';
import { maxLength } from '#/db/utils/constraints';
import { lisContextTypeUri, ltiClaims, ltiPreloadParam, ltiTestUserRole } from '#/lib/lti-vocabulary';
import { spendHandoffToken } from '#/modules/auth/core/tokens/token-lifecycle';
import type { LaunchState } from '#/modules/auth/flows/lti/launch/helpers/launch-state';
import { verifyPlatformSignedToken } from '#/modules/auth/flows/lti/launch/helpers/platform-key-set';
import { ltiIdSchema, ltiPersonClaimsSchema, ltiRolesSchema, profileClaimSchema } from '#/modules/auth/flows/lti/lti-schema';
import type { LtiConnection } from '#/modules/connections/connections-db';
import { findActiveLtiConnections } from '#/modules/connections/connections-queries';

const dbCtx = { var: { db: baseDb } };

/** A launch's `iat` may lie this far from now: the most drift Security Framework 1.1 allows (section 7.5.1). */
const issuedAtWindowSeconds = 5 * 60;

/** The leeway on a launch's `exp` for a platform clock that drifts (Security Framework 1.1, section 5.1.2). */
const clockSkewSeconds = 60;

const ltiLaunchClaimsSchema = ltiPersonClaimsSchema.extend({
  sub: ltiIdSchema,
  [ltiClaims.deploymentId]: ltiIdSchema,
  [ltiClaims.roles]: ltiRolesSchema,
  [ltiClaims.context]: z
    .object({
      id: ltiIdSchema,
      label: profileClaimSchema,
      title: profileClaimSchema,
      type: z
        .array(z.string().max(maxLength.field))
        .max(20)
        .transform((types) => types.map(lisContextTypeUri))
        .optional(),
    })
    .optional(),
  // A platform sends any custom parameters: only this app's own is read
  [ltiClaims.custom]: z
    .object({ [ltiPreloadParam]: z.literal('true').optional() })
    .optional()
    .catch(undefined),
});

/** What the rules read of a launch: its header and claims come from `verifyPlatformSignedToken` alone. */
interface LaunchRuleFacts {
  header: CompactJWSHeaderParameters;
  claims: JWTPayload;
  connection: LtiConnection;
  state: LaunchState;
  /** The value the frame kept under the state's nonce, in its own storage or the platform's. */
  storageValue: string;
  nowSeconds: number;
}

type LaunchInput = Pick<LaunchRuleFacts, 'connection' | 'state' | 'storageValue'> & { token: string };

interface LaunchRule {
  rule: string;
  holds: (facts: LaunchRuleFacts) => boolean | Promise<boolean>;
  /** Error returned when the rule fails; defaults to 401 `lti_launch_invalid` with `meta.rule`. */
  rejection?: { status: 403; type: ErrorKey };
}

const audiences = ({ aud }: JWTPayload) => (aud === undefined ? [] : Array.isArray(aud) ? aud : [aud]);

/** A signed launch's rules in the order of Security Framework 1.1 (section 5.1.3) and LTI Core 1.3 (section 5.3), after `kid`. */
const launchRules: LaunchRule[] = [
  // The certification guide rejects a header without `kid`, which jose otherwise verifies with a single-key set.
  { rule: 'kid', holds: ({ header }) => typeof header.kid === 'string' && header.kid.length > 0 },
  { rule: 'alg', holds: ({ header }) => header.alg === 'RS256' },
  { rule: 'issuer', holds: ({ claims, connection }) => claims.iss === connection.issuer },
  // Only the client id as audience: the tool would have to trust any other (Security Framework 1.1, section 5.1.3).
  {
    rule: 'audience',
    holds: ({ claims, connection }) => {
      const [audience, ...more] = audiences(claims);
      return audience === connection.clientId && !more.length;
    },
  },
  { rule: 'authorized_party', holds: ({ claims, connection }) => claims.azp === undefined || claims.azp === connection.clientId },
  { rule: 'expiry', holds: ({ claims, nowSeconds }) => typeof claims.exp === 'number' && nowSeconds < claims.exp + clockSkewSeconds },
  {
    rule: 'issued_at',
    holds: ({ claims, nowSeconds }) => typeof claims.iat === 'number' && Math.abs(nowSeconds - claims.iat) <= issuedAtWindowSeconds,
  },
  // The launch page framed itself for the connection in state: only that connection's launch finishes.
  { rule: 'state', holds: ({ state, connection }) => state.connection === connection.id },
  // The nonce is the login's one-use token, spent here with the stored value to prevent replay.
  {
    rule: 'nonce',
    holds: async ({ claims, connection, state, storageValue }) => {
      if (claims.nonce !== state.nonce) return false;
      const spent = await spendHandoffToken(dbCtx, { kind: 'lti-nonce', rawToken: storageValue, id: state.nonce });
      return spent.connectionId === connection.id;
    },
  },
  { rule: 'message_type', holds: ({ claims }) => claims[ltiClaims.messageType] === 'LtiResourceLinkRequest' },
  { rule: 'version', holds: ({ claims }) => claims[ltiClaims.version] === '1.3.0' },
  // Every deployment the platform signs under the connection's client id launches (LTI Core 1.3, section 3.1.3).
  { rule: 'deployment_id', holds: ({ claims }) => ltiIdSchema.safeParse(claims[ltiClaims.deploymentId]).success },
  {
    rule: 'target_link_uri',
    holds: ({ claims }) => {
      const target = claims[ltiClaims.targetLinkUri];
      return typeof target === 'string' && URL.canParse(target) && new URL(target).origin === new URL(appConfig.apiUrl).origin;
    },
  },
  {
    rule: 'resource_link',
    holds: ({ claims }) => z.object({ id: ltiIdSchema }).safeParse(claims[ltiClaims.resourceLink]).success,
  },
  { rule: 'context', holds: ({ claims }) => ltiLaunchClaimsSchema.shape[ltiClaims.context].safeParse(claims[ltiClaims.context]).success },
  { rule: 'sub', holds: ({ claims }) => ltiIdSchema.safeParse(claims.sub).success, rejection: { status: 403, type: 'lti_launch_anonymous' } },
  // A missing claim is malformed; an empty list is a launch without a role (LTI Core 1.3, section 5.3.7).
  { rule: 'roles', holds: ({ claims }) => Array.isArray(claims[ltiClaims.roles]) },
  { rule: 'test_user', holds: ({ claims }) => !rolesOf(claims).includes(ltiTestUserRole), rejection: { status: 403, type: 'lti_launch_test_user' } },
];

function rolesOf(claims: JWTPayload) {
  const roles = claims[ltiClaims.roles];
  return Array.isArray(roles) ? roles : [];
}

/**
 * Finds the active LTI connection identified by an unverified launch token before signature checks.
 * @throws AppError 401 `lti_launch_invalid` for a token that does not parse, 401 `lti_platform_unknown` when no
 *   connection matches.
 */
export async function requireLaunchConnection(token: string) {
  const claims = unverifiedClaims(token);
  if (!claims) throw new AppError(401, 'lti_launch_invalid', 'warn', { meta: { rule: 'parse' } });
  const { iss } = claims;
  const clientIds = typeof claims.azp === 'string' ? [claims.azp] : audiences(claims).slice(0, 10);
  const [connection] = typeof iss === 'string' && clientIds.length ? await findActiveLtiConnections(dbCtx, { issuer: iss, clientIds }) : [];
  if (!connection) throw new AppError(401, 'lti_platform_unknown', 'warn', { meta: { issuer: iss ?? null } });
  return connection;
}

/** Unverified claims for looking up the launch's connection; undefined if the header or payload fails to parse. */
function unverifiedClaims(token: string) {
  try {
    decodeProtectedHeader(token);
    return decodeJwt(token);
  } catch {
    return undefined;
  }
}

/**
 * Checks a launch's signature, then its signed header and claims against every rule, and spends its nonce.
 * @returns The launch, beside the claims as the platform signed them.
 * @throws AppError 401 `lti_launch_invalid` with the failed rule in `meta.rule`, 403 `lti_launch_anonymous` or
 *   `lti_launch_test_user`, 401 `lti-nonce_not_found` or `lti-nonce_expired`, and what reading the platform's key set
 *   throws.
 */
export async function validateLtiLaunch({ token, connection, state, storageValue }: LaunchInput) {
  const invalid = (rule: string) => new AppError(401, 'lti_launch_invalid', 'warn', { meta: { rule, connectionId: connection.id } });
  const signed = await verifyPlatformSignedToken(token, connection);
  if (!signed) throw invalid('signature');
  const facts = { ...signed, connection, state, storageValue, nowSeconds: Math.floor(Date.now() / 1000) };
  for (const { rule, holds, rejection } of launchRules) {
    if (await holds(facts)) continue;
    throw rejection ? new AppError(rejection.status, rejection.type, 'warn', { meta: { rule, connectionId: connection.id } }) : invalid(rule);
  }
  const launch = ltiLaunchClaimsSchema.safeParse(signed.claims);
  if (!launch.success) throw invalid('claims');
  return { launch: launch.data, claims: signed.claims };
}
