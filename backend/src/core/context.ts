import type { HttpBindings } from '@hono/node-server';
import type { AccessScope, OrganizationFlags } from 'shared';
import type { WritePreconditions } from '#/core/preconditions';
import type { DbOrTx } from '#/db/db';
import type { ServiceAccountId, UserId } from '#/db/utils/ids';
import type { ProofType } from '#/modules/activities/activities-db';
import type { AuthStrategy, SessionFacts, StepUpMethod } from '#/modules/auth/core';
import type { LtiInstallationRecord } from '#/modules/lti-platform/lti-platform-queries';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import type { RoleBinding } from '#/modules/service-accounts/service-accounts-schema';
import type { TenantRefusal } from '#/modules/tenants/tenant-serving';
import type { TenantModel } from '#/modules/tenants/tenants-db';
import type { UserModel } from '#/modules/user/user-db';

/**
 * A user: its bindings are its membership rows; a session is unmasked (`scopes: null`, which nothing else holds), a
 * delegated token (OAuth) carries the token's scopes. `authStrategy` and `connectionId` say how the person signed in: the session's method and SSO connection, or
 * those of the session that authorized a delegated token; null when a token predates the claim.
 */
type UserActor = {
  kind: 'user';
  id: UserId;
  bindings: MembershipBaseModel[];
  scopes: readonly AccessScope[] | null;
  authStrategy?: AuthStrategy | null;
  connectionId?: string | null;
};

/** A service account behind an API key or token: `bindings` are its stored role bindings, `scopes` the key's or token's mask. */
type ServiceActor = {
  kind: 'service';
  id: ServiceAccountId;
  tenantId: string;
  bindings: RoleBinding[];
  scopes: readonly AccessScope[];
};

/**
 * The actor a request runs as, with the role bindings the permission engine reads. `id` is what provenance
 * columns and the engine's `own` condition compare against; a binding is read for its channel, organization and role.
 */
export type Actor = UserActor | ServiceActor;
export type ActorBinding = Actor['bindings'][number];

/** A tenant that refuses the actor now, with the organization its bindings there name. */
export type RefusedTenant = TenantRefusal & { organizationId: string };

/** Minimal context for query functions that only need a database connection. */
export type DbContext = { var: Pick<Env['Variables'], 'db'> };

/** A connection and the tenant whose rows a lookup reads: the guard's, a tenant transaction's or a row's that named it. */
export type TenantDbContext = { var: Pick<Env['Variables'], 'db' | 'tenantId'> };

/**
 * The request scope the guard chain set, without an actor: `tenantGuard` sets the tenant, `orgGuard` the organization;
 * cross-tenant routes set none.
 */
export type ScopeContext = { var: Partial<Pick<Env['Variables'], 'tenantId' | 'organizationId'>> };

/**
 * Someone acting inside a tenant, whatever proved them: no user row, so it stays callable with an API key or an access token.
 * The organization fields are present only behind `orgGuard`; operations that need them take `OrgContext`.
 */
export type ActorContext = {
  var: Pick<Env['Variables'], 'actor' | 'isSystemAdmin' | 'db' | 'tenantId' | 'tenant' | 'preconditions'> &
    Partial<Pick<Env['Variables'], 'organization' | 'organizationId' | 'archivedChannelIds'>>;
};

/** An actor inside a resolved organization: what `orgGuard` guarantees. */
export type OrgContext = { var: ActorContext['var'] & Pick<Env['Variables'], 'organization' | 'organizationId'> };

/**
 * A signed-in user: `user`, `memberships` and the session beside the actor. The tenant and organization fields are set
 * only behind `tenantGuard` and `orgGuard`, so an operation that reads them runs on a route that mounts those guards or
 * takes the value as an argument. `userGuard` guarantees the actor is a `UserActor`; the type keeps the union because
 * Hono hands every handler the same `Env`.
 */
export type UserContext = { var: Omit<Env['Variables'], 'requestId'> };

/**
 * Request variables; the derived contexts pick from them, narrowest first: `DbContext` (a connection),
 * `ActorContext` (someone acting inside a tenant, no user row), `OrgContext` (plus the organization), `UserContext`
 * (a signed-in user). Each is assignable to the one before it, so type an operation on the narrowest it needs;
 * `ctx.var.user` is a type error on all but the last.
 */
export type Env = {
  Variables: {
    actor: Actor;
    user: UserModel;
    isSystemAdmin: boolean;
    /**
     * What the user can offer to act with the system role the session holds but may not use on this request (`userGuard`
     * only): `sysAdminGuard` and `tenantGuard` answer `step_up_required` with it. Unset where the role counts or is absent.
     */
    withheldSystemRole?: StepUpMethod[];
    /** `orgGuard` merges the config defaults under the row's sparse flags. */
    organization: OrganizationModel & { organizationFlags: OrganizationFlags; membership: MembershipBaseModel | null };
    organizationId: string;
    /** The organization's archived channel ids (`orgGuard`), which refuse a write in them (`assertNotArchived`). */
    archivedChannelIds?: ReadonlySet<string>;
    /**
     * A user's membership rows in the tenants that serve the request now, with the join time and the inviter's id: the
     * rows `actor.bindings` holds (`setAdmittedUserActor`). A service actor has none.
     */
    memberships: (MembershipBaseModel & { createdAt: string; createdBy: string | null })[];
    /**
     * The tenants the actor holds bindings in that refuse it now, by id, which no membership or binding of the request
     * holds. Read only to tell the actor why or where to sign in, never to grant.
     */
    refusedTenants: ReadonlyMap<string, RefusedTenant>;
    /** The authenticated session's facts (`userGuard` only). */
    session: SessionFacts;
    /**
     * What proved the actor, which each write's activity records: the session, the API key, or the access token by
     * the grant, API key or LTI registration it names. Unset where no guard proves one.
     */
    proof?: { type: ProofType; id: string };
    /** The content of this browser's step-up cookie (`userGuard` only): the session's step-up stamp counts only with it. */
    stepUpCookie?: string;
    /** The share code a visitor's request presents, which `accessFrom` hands to the permission engine; an actor's access drops it. */
    shareCode?: string;
    /** The installed LTI tool the request acts as, with its registration and approval (`ltiToolGuard` only). */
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
