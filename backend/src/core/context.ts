// review:unreviewed

import type { HttpBindings } from '@hono/node-server';
import type { Context } from 'hono';
import type { AccessScope, OrganizationFlags, OrganizationSetupConfig } from 'shared';
import type { WritePreconditions } from '#/core/preconditions';
import type { DbOrTx } from '#/db/db';
import type { ServiceAccountId, UserId } from '#/db/utils/ids';
import type { ProofType } from '#/modules/activities/activities-db';
import type { AuthMethod, SessionFacts, StepUpMethod } from '#/modules/auth/core';
import type { LtiInstallationRecord } from '#/modules/lti-platform/lti-platform-queries';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import type { RoleBinding } from '#/modules/service-accounts/service-accounts-schema';
import type { TenantModel } from '#/modules/tenants/tenants-db';
import type { UserModel } from '#/modules/user/user-db';

/**
 * A user acting through a session (`scopes: null`, unmasked) or a delegated token (the token's scopes).
 * `authMethod` and `connectionId` name the sign-in behind the session or token; null when a token predates the claim.
 */
export interface UserActor {
  kind: 'user';
  id: UserId;
  bindings: MembershipBaseModel[];
  scopes: readonly AccessScope[] | null;
  authMethod?: AuthMethod | null;
  connectionId?: string | null;
}

/** A service account behind an API key or access token; `scopes` is the key's or token's mask. */
export interface ServiceActor {
  kind: 'service_account';
  id: ServiceAccountId;
  tenantId: string;
  bindings: RoleBinding[];
  scopes: readonly AccessScope[];
}

/** The actor a request runs as; `id` is what provenance columns and the engine's `own` condition compare against. */
export type Actor = UserActor | ServiceActor;
export type ActorBinding = Actor['bindings'][number];

/** Minimal context for query functions that only need a database connection. */
export interface DbContext {
  var: Pick<Env['Variables'], 'db'>;
}

/** A connection and the tenant whose rows a lookup reads, taken from the guard, a tenant transaction or a row. */
export interface TenantDbContext {
  var: Pick<Env['Variables'], 'db'> & Pick<GuardVariables, 'tenantId'>;
}

/** The ids `tenantGuard` and `orgGuard` set, without an actor; a cross-tenant route sets neither. */
export interface TenantOrgIdsContext {
  var: Partial<Pick<GuardVariables, 'tenantId' | 'organizationId'>>;
}

/** Someone acting inside a tenant by any proof, an API key or an access token included, without a user row. */
export interface ActorContext {
  var: Pick<GuardVariables, 'actor' | 'tenantId' | 'tenant'> &
    Pick<Env['Variables'], 'db' | 'preconditions' | 'organization' | 'organizationId' | 'archivedChannelIds'>;
}

/** An actor inside a resolved organization: what `orgGuard` guarantees. */
export interface OrgContext {
  var: ActorContext['var'] & Pick<GuardVariables, 'organization' | 'organizationId' | 'archivedChannelIds'>;
}

/** A signed-in user; the tenant and organization fields are set only behind `tenantGuard` and `orgGuard`. */
export interface UserContext {
  var: Omit<Env['Variables'], 'requestId'> & Pick<GuardVariables, GuardContextVariables['actor' | 'session']>;
}

/** Request variables a guard sets: a handler's `ctx.var` holds each only behind the guard that sets it. */
export interface GuardVariables {
  actor: Actor;
  user: UserModel;
  isSystemAdmin: boolean;
  /** `orgGuard` merges the config defaults under the row's sparse flags and setup config. */
  organization: OrganizationModel & {
    organizationFlags: OrganizationFlags;
    setupConfig: OrganizationSetupConfig;
    membership: MembershipBaseModel | null;
  };
  organizationId: string;
  /** The organization's archived channel ids (`orgGuard`), which refuse a write in them (`requireUnarchived`). */
  archivedChannelIds: ReadonlySet<string>;
  /** The membership rows `actor.bindings` holds, in the tenants serving this request; a service actor has none. */
  memberships: (MembershipBaseModel & { createdAt: string; createdBy: string | null })[];
  session: SessionFacts;
  tenantId: string;
  tenant: TenantModel;
}

/** The variables each `provides` entry of a guard sets. */
export interface GuardContextVariables {
  actor: 'actor' | 'isSystemAdmin';
  public: never;
  session: 'user' | 'session' | 'memberships';
  tenant: 'tenantId' | 'tenant';
  organization: 'organization' | 'organizationId' | 'archivedChannelIds';
}

/** What a guard sets for the guards after it; only `publicGuard` sets `public`, only `userGuard` sets `session`. */
export type GuardContext = keyof GuardContextVariables;

/** The env behind a guard that provides or requires `C`: those variables are present. */
export type GuardEnv<C extends GuardContext> = Env & { Variables: Pick<GuardVariables, GuardContextVariables[C]> };

/**
 * Any route's Hono context, for a helper that reads the request or answers, whatever guards ran.
 * Joined with an operation context (`RequestContext & UserContext`) it reads that context's variables.
 */
// biome-ignore lint/suspicious/noExplicitAny: a Hono `Context` of one env fits no other, which untyped variables admit
export type RequestContext = Context<{ Bindings: HttpBindings; Variables: any }> & { var: Env['Variables'] };

/** Request variables before any guard ran, which `DbContext`, `ActorContext`, `OrgContext` and `UserContext` narrow. */
export interface Env {
  Variables: Partial<GuardVariables> & {
    /** Step-up methods that would unlock the session's system role; unset when the role counts or is absent. */
    systemRoleStepUpMethods?: StepUpMethod[];
    /** What proved the actor; an access token's `id` is the OAuth grant, API key or LTI registration it names. */
    proof?: { type: ProofType; id: string };
    /** This browser's step-up cookie (`userGuard` only); the session's step-up stamp counts only with it. */
    stepUpCookie?: string;
    /** The share code a visitor presents; the permission engine reads it only for a request without an actor. */
    shareCode?: string;
    /** The installed LTI tool the request acts as (`ltiToolGuard` only). */
    ltiInstallation?: LtiInstallationRecord;
    requestId: string;
    /** Set by every route's first guard, which `createXRoute` requires; unset in a listener or the error handler before a guard. */
    db: DbOrTx;
    /** Status of the error `appErrorHandler` answered, also when it answered with a redirect. */
    errorStatus?: number;
    /** Where a refusal of this request redirects to. */
    errorPagePath?: string;
    /** The `operationId` of the matched route, set before its first guard. */
    operationId?: string;
    preconditions?: WritePreconditions;
  };
  /** @link https://hono.dev/docs/getting-started/nodejs#access-the-raw-node-js-apis */
  Bindings: HttpBindings;
}
