import type { Context, Hono } from 'hono';
import type { Job, Queue, WorkOptions } from 'pg-boss';
import type { ChannelEntityType, EntityIdColumnKey, EntityType, ProductEntityType, TrackedEventType } from 'shared';
import { type ModuleConfig, registerModule } from 'shared/module-registry';
import type { DbContext, Env } from '#/core/context';
import type { DbOrTx } from '#/db/db';
import type { AppBackendServiceName } from '#/env-service-secrets';
import type { MutationHandler } from '#/lib/mutation-bus';
import type { SecurityEventDeclaration } from '#/modules/activities/security-event-types';
import type { StreamSignalDeclaration } from '#/modules/entities/stream/audiences';
import type { InsertMembershipModel } from '#/modules/memberships/memberships-db';
import type { NotificationKind } from '#/modules/notification/notification-kinds';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import type { TenantModel } from '#/modules/tenants/tenants-db';
import type { UserModel } from '#/modules/user/user-db';
import type { YjsEditable } from '#/modules/yjs/operations/authorize-yjs-editor';
import type { YjsMaterializer } from '#/modules/yjs/yjs-materializers';
import type { EntityModel } from '#/tables';

/**
 * A job on a singleton queue named after it, run once per period by the jobs service; a throw is not retried.
 * Two runs overlap only when a run outlives `expireInSeconds` and a second jobs service starts the next run.
 */
export interface BackendJob {
  /** Queue and schedule name, unique across jobs and queues. */
  name: string;
  /** Five-field cron expression, evaluated in UTC. */
  cron: string;
  run: () => Promise<unknown>;
  /** Seconds before the store fails an active run, while its handler goes on; defaults to pg-boss's 15 minutes. */
  expireInSeconds?: number;
}

/** A pg-boss job handler, called with one batch (`batchSize` 1 by default); a throw fails every job of the batch. */
export type BackendQueueHandler = (jobs: Job<Record<string, unknown>>[]) => Promise<unknown>;

/**
 * A module's queue, worked by the jobs service when it has a `handler`, else by another service.
 * A dead-letter queue named here must be declared as a queue too.
 */
export interface BackendQueue extends Omit<Queue, 'name' | 'notify'> {
  name: string;
  handler?: BackendQueueHandler;
  /** pg-boss work options for `handler`; `notify` wake-ups are on. */
  work?: Omit<WorkOptions, 'includeMetadata' | 'transactional' | 'perJobResults'>;
}

type DaemonStop = () => unknown;

/**
 * Long-lived work a module runs in a service, started in registration order; a throw in `start` fails the boot.
 * `start` imports its code lazily: every process loads every module.
 */
export interface BackendDaemon {
  /** `api` runs it in every API process, `jobs` in the one jobs service, which `singleVM` folds into the API. */
  service: 'api' | 'jobs';
  start: () => DaemonStop | Promise<DaemonStop>;
}

/** A handler app a module mounts. */
export type BackendRouteApp = Hono<Env>;

/** A handler app and its mount path; of two routes that match one request, the first registered answers. */
export interface BackendRoute {
  /** Mount path, e.g. `/me` or `/tenants/:tenantId/organizations/:organizationId/attachments`. */
  path: string;
  app: BackendRouteApp;
}

/**
 * A request from outside the app's pages that the CSRF check admits by design.
 * Its route must prove the caller by a token, nonce, signature or key, never by the session cookie.
 */
export interface CrossSiteRequest {
  /** Runs on every request ahead of routing (`ctx.req.path` is the routed path) and must match no other request. */
  matches: (ctx: Context<Env>) => boolean;
  /** Writes no request log line and no span, for a route whose own line or span would come back to it. */
  untraced?: true;
}

/** A notification's subject row; modules return their own rows widened to this. */
export interface NotificationSubjectRow {
  id: string;
  createdBy: string | null;
  organizationId: string;
  /** Stored body; the fan-out reads mentions from it. */
  description?: string | null;
  [key: string]: unknown;
}

/** A would-be inbox row. */
export interface NotificationCandidate {
  userId: string;
  kind: NotificationKind;
}

/**
 * A product module's notification overrides; only its published, non-deleted rows are read as subjects.
 * A mention notifies only users of the row's organization who may read the row and were not told before.
 */
export interface ModuleNotifications<TRow extends NotificationSubjectRow = NotificationSubjectRow> {
  // Row readers are methods: a declaration typed to its module's `TRow` stays assignable to the registry's base type.
  /** Recipients beyond mentions, each with a notification kind. */
  resolveRecipients?(tx: DbOrTx, row: TRow): Promise<NotificationCandidate[]>;
  /** Grouping/deep-link context id for a row (e.g. the host thread); defaults to the row's own id. */
  resolveContextId?(row: TRow): string;
  /** False for a created row whose mentioned users were already told, e.g. a merge; defaults to true. */
  readsMentionsOnCreate?(row: TRow): boolean;
  /** Display names for context ids, read inside a tenant transaction. */
  loadContextNames?: (tx: DbOrTx, ids: string[]) => Promise<Map<string, string>>;
}

/** The channel a membership is being inserted for. */
export type MembershipChannel = EntityModel<ChannelEntityType> & { [key: string]: unknown; tenantId: string };

/** Membership columns a module may set: none that identifies the membership or places it in the hierarchy. */
export type MembershipModuleColumns = Partial<
  Omit<InsertMembershipModel, 'id' | 'tenantId' | 'channelType' | 'channelId' | 'userId' | 'role' | EntityIdColumnKey<EntityType>>
>;

/**
 * A module's columns on a membership, resolved in the caller's transaction before the insert; undefined adds none.
 * Skipped for a membership whose caller gave `extraFields`.
 */
export type MembershipColumnsResolver = (
  ctx: DbContext,
  membership: { userId: string; role: InsertMembershipModel['role']; entity: MembershipChannel },
) => Promise<MembershipModuleColumns | undefined>;

/** Rows `createDemo` wrote before the hooks run; the demo account administers `organization`. */
export interface DemoCreated {
  user: UserModel;
  tenant: TenantModel;
  organization: OrganizationModel;
}

/**
 * Fills a demo with content inside the create's tenant transaction: a throw rolls the whole demo back.
 * Product rows go through `ctx.var.db`, which runs as the demo's tenant.
 */
export type DemoCreatedHook = (ctx: DbContext, demo: DemoCreated) => Promise<void>;

/**
 * An app's service (`appBackendServices`), run in its own process when `SERVICE` names it, in the API process under `singleVM`.
 * `start` imports the service's code lazily: every process loads the module file.
 */
export interface BackendService {
  name: AppBackendServiceName;
  /** Starts on `port` when its service is enabled; with `inProcess` false, also its telemetry and shutdown handler. */
  start(options: { port: number; inProcess: boolean }): Promise<void>;
  stop(): unknown;
}

/** Shared module metadata plus backend-only capabilities. */
export interface BackendModule extends ModuleConfig {
  productEntity?: ProductEntityType;
  /** Yjs collab-session materializer for `productEntity`. */
  yjsMaterializer?: YjsMaterializer;
  /** Refuses Yjs and API writes to a `productEntity` row's description, judged on the stored row before the write. */
  yjsEditable?: YjsEditable;
  /** In-request reactions keyed by `<type>.<verb>`; a module may react to any tracked type, several to one event. */
  onMutation?: { [E in TrackedEventType]?: MutationHandler<E> };
  /** Fills a new demo; every module's hook runs, in registration order. */
  onDemoCreated?: DemoCreatedHook;
  membershipColumns?: MembershipColumnsResolver;
  jobs?: BackendJob[];
  queues?: BackendQueue[];
  daemons?: BackendDaemon[];
  /** Notification source for `productEntity`: `true` for the table-derived defaults, or overrides. */
  notifications?: true | ModuleNotifications;
  signals?: StreamSignalDeclaration[];
  /** Security events this module records as activities. */
  securityEvents?: SecurityEventDeclaration[];
  routes?: BackendRoute[];
  service?: BackendService;
  crossSiteRequests?: CrossSiteRequest[];
}

const backendModules: BackendModule[] = [];
const listeners: ((module: BackendModule) => void)[] = [];
const backendJobs: BackendJob[] = [];
const backendQueues: BackendQueue[] = [];
const backendRoutes: BackendRoute[] = [];
const backendServices: BackendService[] = [];
const backendCrossSiteRequests: CrossSiteRequest[] = [];

/** Registers a module's metadata and backend capabilities; call it once, at module load. */
export function defineBackendModule(module: BackendModule): void {
  const {
    productEntity: _productEntity,
    yjsMaterializer: _yjsMaterializer,
    yjsEditable: _yjsEditable,
    onMutation: _onMutation,
    onDemoCreated: _onDemoCreated,
    membershipColumns: _membershipColumns,
    jobs = [],
    queues = [],
    daemons: _daemons,
    routes = [],
    crossSiteRequests = [],
    notifications: _notifications,
    signals: _signals,
    securityEvents: _securityEvents,
    service,
    ...metadata
  } = module;
  registerModule(metadata);
  backendModules.push(module);
  backendJobs.push(...jobs);
  backendQueues.push(...queues);
  backendRoutes.push(...routes);
  if (service) backendServices.push(service);
  backendCrossSiteRequests.push(...crossSiteRequests);
  for (const listener of listeners) listener(module);
}

/** Every module's route mounts, in the registration order the entrypoint applies them in. */
export const getBackendRoutes = (): readonly BackendRoute[] => backendRoutes;

/** Every module's cross-site requests. */
export const getCrossSiteRequests = (): readonly CrossSiteRequest[] => backendCrossSiteRequests;

/** Jobs from every module definition, in registration order. */
export const getBackendJobs = (): readonly BackendJob[] => backendJobs;

/** Queues from every module definition, in registration order. */
export const getBackendQueues = (): readonly BackendQueue[] => backendQueues;

/** The app's services from every module definition, in registration order. */
export const getBackendServices = (): readonly BackendService[] => backendServices;

/** Starts the daemons every module declares for `service`, one after another; resolves to the stop of them all. */
export async function startDaemons(service: BackendDaemon['service']): Promise<() => Promise<void>> {
  const stops: DaemonStop[] = [];
  for (const daemon of backendModules.flatMap((module) => module.daemons ?? [])) {
    if (daemon.service === service) stops.push(await daemon.start());
  }
  return async () => {
    await Promise.all(stops.map((stop) => stop()));
  };
}

/** Subscribe to backend module registrations; replays modules already registered. */
export function onBackendModuleRegister(listener: (module: BackendModule) => void): void {
  listeners.push(listener);
  for (const module of backendModules) listener(module);
}
