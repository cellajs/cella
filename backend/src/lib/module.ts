import type { Context, Hono } from 'hono';
import type { Job, Queue, WorkOptions } from 'pg-boss';
import type { ChannelEntityType, ProductEntityType } from 'shared';
import { type ModuleConfig, registerModule } from 'shared/module-registry';
import type { Env } from '#/core/context';
import type { AppBackendServiceName } from '#/env-service-secrets';
import type { SecurityEventDeclaration } from '#/modules/activities/security-event-types';
import type { StreamSignalDeclaration } from '#/modules/entities/stream/audiences';
import type { ModuleNotifications } from '#/modules/notification/notification-sources';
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

/** The channel a membership is being inserted for. */
export type MembershipChannel = EntityModel<ChannelEntityType> & { [key: string]: unknown; tenantId: string };

/**
 * An app's service (`appBackendServices`), run in its own process when `SERVICE` names it, in the API process under `singleVM`.
 * `start` imports the service's code lazily: every process loads the module file.
 */
export interface BackendService {
  name: AppBackendServiceName;
  /** Starts the enabled service on its port, `appConfig.services[name].port`; the process owns telemetry and shutdown. */
  start(): Promise<void>;
  stop(): unknown;
}

/** A product's hooks, which the Yjs and notification modules look up by `entityType`; one module declares each product. */
export interface ProductModuleConfig {
  entityType: ProductEntityType;
  /** The update operation the relay saves each merged document through: it makes the description collaborative. */
  yjsMaterializer?: YjsMaterializer;
  /** Refuses Yjs and API writes to the description of a row it closes, judged on the stored row before the write. */
  yjsEditable?: YjsEditable;
  /** Makes the product a notification source; `{}` takes the table-derived defaults. */
  notifications?: ModuleNotifications;
}

/**
 * Shared module metadata plus backend-only capabilities.
 * A mutation handler, a demo filler or membership columns register through the owning module's function at load.
 */
export interface BackendModule extends ModuleConfig {
  product?: ProductModuleConfig;
  jobs?: BackendJob[];
  queues?: BackendQueue[];
  daemons?: BackendDaemon[];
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
const products = new Map<ProductEntityType, ProductModuleConfig>();

/**
 * Registers a module's metadata and backend capabilities; call it once, at module load.
 * @throws Error for a product another module already declares.
 */
export function defineBackendModule(module: BackendModule): void {
  const {
    jobs = [],
    queues = [],
    daemons: _daemons,
    routes = [],
    crossSiteRequests = [],
    signals: _signals,
    securityEvents: _securityEvents,
    service,
    product,
    ...metadata
  } = module;
  if (product) {
    const declaring = backendModules.find((other) => other.product?.entityType === product.entityType);
    if (declaring) throw new Error(`Module '${module.name}' declares product '${product.entityType}', which module '${declaring.name}' declares`);
    products.set(product.entityType, product);
  }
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

/** The product block a module declares for `entityType`; undefined when none does. */
export const getProductModule = (entityType: ProductEntityType): ProductModuleConfig | undefined => products.get(entityType);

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
