// review:unreviewed

import type { HttpBindings } from '@hono/node-server';
import type { Context } from 'hono';
import type { AccessScope, OrganizationFlags, OrganizationSetupConfig } from 'shared';
import type { ErrorKey } from '#/core/app-error';
import type { WritePreconditions } from '#/core/preconditions';
import type { DbOrTx } from '#/db/db';
import type { ServiceAccountId, UserId } from '#/db/utils/ids';
import type { ProofType } from '#/modules/activities/activities-db';
import type { AuthMethod, SessionFacts, StepUpMethod } from '#/modules/auth/core';
import type { LtiInstallationRecord } from '#/modules/lti-platform/lti-platform-queries';
import type { MembershipBase } from '#/modules/memberships/helpers/select';
import type { ResourceRef } from '#/modules/oauth-server/resources';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import type { RoleBinding } from '#/modules/service-accounts/service-accounts-schema';
import type { TenantModel } from '#/modules/tenants/tenants-db';
import type { UserModel } from '#/modules/user/user-db';

/** User acting through a session (`scopes: null`, unmasked) or a delegated token; `authMethod` is null without a recorded sign-in, `connectionId` for one through no connection. */
export interface UserActor {
  kind: 'user';
  id: UserId;
  bindings: MembershipBase[];
  scopes: readonly AccessScope[] | null;
  authMethod: AuthMethod | null;
  connectionId: string | null;
}

/** A service account behind an API key or access token; `scopes` is the key's or token's mask. */
interface ServiceActor {
  kind: 'service_account';
  id: ServiceAccountId;
  organizationId: string;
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

/** A connection and the organization whose rows a lookup reads, taken from the guard, a tenant transaction or a row. */
export interface TenantDbContext {
  var: Pick<Env['Variables'], 'db'> & Pick<GuardVariables, 'organizationId'>;
}

/** The organization id `tenantGuard` sets, without an actor; a route across organizations sets none. */
export interface OrganizationIdContext {
  var: Partial<Pick<GuardVariables, 'organizationId'>>;
}

/** Someone acting inside a tenant by any proof, an API key or an access token included, without a user row. */
export interface ActorContext {
  var: Pick<GuardVariables, 'actor' | 'organizationId' | 'tenant'> &
    Pick<Env['Variables'], 'db' | 'preconditions' | 'organization' | 'archivedChannelIds'>;
}

/** An actor inside a resolved organization: what `orgGuard` guarantees. */
export interface OrgContext {
  var: ActorContext['var'] & Pick<GuardVariables, 'organization' | 'archivedChannelIds'>;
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
    membership: MembershipBase | null;
  };
  /** The route's organization, lowercased (`tenantGuard`): also the id of its tenant. */
  organizationId: string;
  /** Archived channel ids in the organization (`orgGuard`), rejected on writes by `requireUnarchived`. */
  archivedChannelIds: ReadonlySet<string>;
  /** The membership rows `actor.bindings` holds, in the tenants serving this request; a service actor has none. */
  memberships: (MembershipBase & { createdAt: string; createdBy: string | null })[];
  session: SessionFacts;
  tenant: TenantModel;
}

/** The variables each `provides` entry of a guard sets. */
interface GuardContextVariables {
  actor: 'actor' | 'isSystemAdmin';
  public: never;
  session: 'user' | 'session' | 'memberships';
  tenant: 'organizationId' | 'tenant';
  organization: 'organization' | 'archivedChannelIds';
}

/** What a guard sets for the guards after it; only `publicGuard` sets `public`, only `userGuard` sets `session`. */
export type GuardContext = keyof GuardContextVariables;

/** The env behind a guard that provides or requires `C`: those variables are present. */
export type GuardEnv<C extends GuardContext> = Env & { Variables: Pick<GuardVariables, GuardContextVariables[C]> };

/** Hono context for helpers that read the request or respond regardless of guards; join with an operation context to read its variables. */
// biome-ignore lint/suspicious/noExplicitAny: a Hono `Context` of one env fits no other, which untyped variables admit
export type RequestContext = Context<{ Bindings: HttpBindings; Variables: any }> & { var: Env['Variables'] };

/** Request variables before any guard ran, which `DbContext`, `ActorContext`, `OrgContext` and `UserContext` narrow. */
export interface Env {
  Variables: Partial<GuardVariables> & {
    /** Step-up methods that would unlock the session's system role; unset when the role counts or is absent. */
    systemRoleStepUpMethods?: StepUpMethod[];
    /** Actor proof; an access token's `id` identifies its OAuth grant, API key, or LTI registration. */
    proof?: { type: ProofType; id: string };
    /** The resource whose guard accepted the request's access token (`challengeRejection`); a session or an API key sets none. */
    tokenResource?: ResourceRef;
    /** This browser's step-up cookie (`userGuard` only); the session's step-up stamp counts only with it. */
    stepUpCookie?: string;
    /** The link code a visitor presents; the permission engine reads it only for a request without an actor. */
    linkCode?: string;
    /** The installed LTI tool the request acts as (`ltiToolGuard` only). */
    ltiInstallation?: LtiInstallationRecord;
    requestId: string;
    /** Set by every route's first guard, which `createXRoute` requires; unset in a listener or the error handler before a guard. */
    db: DbOrTx;
    /** HTTP status returned by `appErrorHandler`, including redirects. */
    errorStatus?: number;
    /** The rejection `appErrorHandler` responded with, which the request span records: `status` also behind a redirect. */
    rejection?: { type: ErrorKey; status: number; reason?: string };
    /** Redirect target when this request is rejected. */
    errorPagePath?: string;
    /** The `operationId` of the matched route, set before its first guard. */
    operationId?: string;
    preconditions?: WritePreconditions;
  };
  /** @link https://hono.dev/docs/getting-started/nodejs#access-the-raw-node-js-apis */
  Bindings: HttpBindings & {
    /** Set by the MCP endpoint on the route request it runs in process; a request from outside cannot set it. */
    mcpToolCall?: true;
  };
}
