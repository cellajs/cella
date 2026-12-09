import type { HttpBindings } from '@hono/node-server';
import type { AccessScope, OrganizationFlags } from 'shared';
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
export type UserActor = {
  kind: 'user';
  id: UserId;
  bindings: MembershipBaseModel[];
  scopes: readonly AccessScope[] | null;
  authMethod?: AuthMethod | null;
  connectionId?: string | null;
};

/** A service account behind an API key or access token; `scopes` is the key's or token's mask. */
export type ServiceActor = {
  kind: 'service_account';
  id: ServiceAccountId;
  tenantId: string;
  bindings: RoleBinding[];
  scopes: readonly AccessScope[];
};

/** The actor a request runs as; `id` is what provenance columns and the engine's `own` condition compare against. */
export type Actor = UserActor | ServiceActor;
export type ActorBinding = Actor['bindings'][number];

/** Minimal context for query functions that only need a database connection. */
export type DbContext = { var: Pick<Env['Variables'], 'db'> };

/** A connection and the tenant whose rows a lookup reads, taken from the guard, a tenant transaction or a row. */
export type TenantDbContext = { var: Pick<Env['Variables'], 'db' | 'tenantId'> };

/** The ids `tenantGuard` and `orgGuard` set, without an actor; a cross-tenant route sets neither. */
export type TenantOrgIdsContext = { var: Partial<Pick<Env['Variables'], 'tenantId' | 'organizationId'>> };

/** Someone acting inside a tenant by any proof, an API key or an access token included, without a user row. */
export type ActorContext = {
  var: Pick<Env['Variables'], 'actor' | 'db' | 'tenantId' | 'tenant' | 'preconditions'> &
    Partial<Pick<Env['Variables'], 'organization' | 'organizationId' | 'archivedChannelIds'>>;
};

/** An actor inside a resolved organization: what `orgGuard` guarantees. */
export type OrgContext = { var: ActorContext['var'] & Pick<Env['Variables'], 'organization' | 'organizationId' | 'archivedChannelIds'> };

/** A signed-in user; the tenant and organization fields are set only behind `tenantGuard` and `orgGuard`. */
export type UserContext = { var: Omit<Env['Variables'], 'requestId'> };

/** Request variables, which `DbContext`, `ActorContext`, `OrgContext` and `UserContext` pick from, narrowest first. */
export type Env = {
  Variables: {
    actor: Actor;
    user: UserModel;
    isSystemAdmin: boolean;
    /** Step-up methods that would unlock the session's system role; unset when the role counts or is absent. */
    withheldSystemRole?: StepUpMethod[];
    /** `orgGuard` merges the config defaults under the row's sparse flags. */
    organization: OrganizationModel & { organizationFlags: OrganizationFlags; membership: MembershipBaseModel | null };
    organizationId: string;
    /** The organization's archived channel ids (`orgGuard`), which refuse a write in them (`requireUnarchived`). */
    archivedChannelIds: ReadonlySet<string>;
    /** The membership rows `actor.bindings` holds, in the tenants serving this request; a service actor has none. */
    memberships: (MembershipBaseModel & { createdAt: string; createdBy: string | null })[];
    /** Set only behind `userGuard`. */
    session: SessionFacts;
    /** What proved the actor; an access token's `id` is the OAuth grant, API key or LTI registration it names. */
    proof?: { type: ProofType; id: string };
    /** This browser's step-up cookie (`userGuard` only); the session's step-up stamp counts only with it. */
    stepUpCookie?: string;
    /** The share code a visitor presents; the permission engine reads it only for a request without an actor. */
    shareCode?: string;
    /** The installed LTI tool the request acts as (`ltiToolGuard` only). */
    ltiInstallation?: LtiInstallationRecord;
    requestId: string;
    db: DbOrTx;
    tenantId: string;
    tenant: TenantModel;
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
};
