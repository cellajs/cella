// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Hono } from 'hono';
import type { Job, Queue, WorkOptions } from 'pg-boss';
import type { ProductEntityType } from 'shared';
import type { ModuleConfig } from 'shared/module-registry';
import { isRecord } from 'shared/utils/as-record';
import type { Env, RequestContext } from '#/core/context';
import { registerModuleTag } from '#/core/openapi-tag-registry';
import type { AppBackendServiceName } from '#/env-service-secrets';
import type { ActDeclaration } from '#/modules/activities/act-types';
import type { StreamSignalDeclaration } from '#/modules/entities/stream/audiences';
import type { ModuleNotifications } from '#/modules/notification/notification-sources';
import type { YjsMaterializer } from '#/modules/yjs/yjs-materializers';
import type { AnyEmailTemplateDef } from '../../emails/types';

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

/** Module queue, worked by the jobs service through `handler`; a job that fails its last retry stays failed in this queue. */
export type BackendQueue = Omit<Queue, 'name' | 'notify' | 'deadLetter'> & {
  name: string;
  handler: BackendQueueHandler;
  /** pg-boss work options for `handler`; `notify` wake-ups are on. */
  work?: Omit<WorkOptions, 'includeMetadata' | 'transactional' | 'perJobResults'>;
};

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
type BackendRouteApp = Hono<Env>;

/** Handler app and mount path; when routes overlap, the first registered handles the request. */
export interface BackendRoute {
  /** Mount path, e.g. `/me` or `/organizations/:organizationId/attachments`. */
  path: string;
  app: BackendRouteApp;
}

/**
 * A request from outside the app's pages that the CSRF check admits by design.
 * Its route must prove the caller by a token, nonce, signature or key, never by the session cookie.
 */
export interface CrossSiteRequest {
  /** Runs on every request ahead of routing (`ctx.req.path` is the routed path) and must match no other request. */
  matches: (ctx: RequestContext) => boolean;
  /** Writes no request log line and no span, for a route whose own line or span would come back to it. */
  untraced?: true;
}

/**
 * App service (`appBackendServices`), run standalone when selected by `SERVICE` or in-process under `singleVM`.
 * `start` imports code lazily because every process loads the module file.
 */
export interface BackendService {
  name: AppBackendServiceName;
  /** Starts the enabled service on its port, `appConfig.services[name].port`; the process owns telemetry and shutdown. */
  start: () => Promise<void>;
  stop: () => unknown;
}

/** A product's hooks, which the Yjs and notification modules look up by `entityType`; one module declares each product. */
export interface ProductModuleConfig {
  entityType: ProductEntityType;
  /** The update operation the relay materializes each merged document through: it makes the description collaborative. */
  yjsMaterializer?: YjsMaterializer;
  /** Makes the product a notification source; `{}` takes the table-derived defaults. */
  notifications?: ModuleNotifications;
}

/**
 * Shared module metadata plus backend-only capabilities.
 * A module reacts to another module's write through `onMutation`, called at boot.
 */
export interface BackendModule extends ModuleConfig {
  product?: ProductModuleConfig;
  jobs?: BackendJob[];
  queues?: BackendQueue[];
  daemons?: BackendDaemon[];
  signals?: StreamSignalDeclaration[];
  /** Acts this module records as activities. */
  acts?: ActDeclaration[];
  routes?: BackendRoute[];
  service?: BackendService;
  crossSiteRequests?: CrossSiteRequest[];
  /** Email templates this module owns: the dev preview route and the email tests list them. */
  emails?: AnyEmailTemplateDef[];
}

const backendModules: BackendModule[] = [];
const listeners: ((module: BackendModule) => void)[] = [];
const backendJobs: BackendJob[] = [];
const backendQueues: BackendQueue[] = [];
const backendRoutes: BackendRoute[] = [];
const backendServices: BackendService[] = [];
const backendCrossSiteRequests: CrossSiteRequest[] = [];
const products = new Map<ProductEntityType, ProductModuleConfig>();
const emailTemplates = new Map<string, AnyEmailTemplateDef>();

/**
 * Registers a module's metadata and backend capabilities; call it once, at module load.
 * @throws Error for a product or an email name another module already declares, or a product route without the product's switch.
 */
export function defineBackendModule(module: BackendModule): void {
  const { jobs = [], queues = [], routes = [], crossSiteRequests = [], service, product, emails = [] } = module;
  if (product) {
    const declaring = backendModules.find((other) => other.product?.entityType === product.entityType);
    if (declaring) throw new Error(`Module '${module.name}' declares product '${product.entityType}', which module '${declaring.name}' declares`);
    validateProductSwitches(module.name, product.entityType, routes);
    products.set(product.entityType, product);
  }
  for (const email of emails) {
    if (emailTemplates.has(email.name)) throw new Error(`Module '${module.name}' declares email '${email.name}', which another module declares`);
    emailTemplates.set(email.name, email);
  }
  registerModuleTag(module);
  backendModules.push(module);
  backendJobs.push(...jobs);
  backendQueues.push(...queues);
  backendRoutes.push(...routes);
  if (service) backendServices.push(service);
  backendCrossSiteRequests.push(...crossSiteRequests);
  for (const listener of listeners) listener(module);
}

/**
 * Rejects at boot a product module's route without the product's switch, which would stay open while the product is switched off.
 * The module's `createXRoutes` props give it to every route; a route's own switch joins it.
 */
function validateProductSwitches(moduleName: string, entityType: ProductEntityType, routes: BackendRoute[]): void {
  for (const mount of routes) {
    if (!(mount.app instanceof OpenAPIHono)) {
      throw new Error(
        `Module '${moduleName}' declares product '${entityType}' and mounts at ${mount.path} an app without an OpenAPI registry. Build it with OpenAPIHono and createXRoutes, which gives each route the module's switch.`,
      );
    }
    for (const definition of mount.app.openAPIRegistry.definitions) {
      if (definition.type !== 'route') continue;
      const enabledBy: unknown = 'x-enabled-by' in definition.route ? definition.route['x-enabled-by'] : undefined;
      if (isRecord(enabledBy) && enabledBy.product === entityType) continue;
      const { method, path } = definition.route;
      throw new Error(
        `Module '${moduleName}' declares product '${entityType}', but its route ${method.toUpperCase()} ${path} at ${mount.path} is not switched off with it. Pass { tags, xEnabledBy: { product: '${entityType}' } } as the first argument of its createXRoutes.`,
      );
    }
  }
}

/** Every module's route mounts, in the registration order the entrypoint applies them in. */
export const getBackendRoutes = (): readonly BackendRoute[] => backendRoutes;

/** The product block a module declares for `entityType`; undefined when none does. */
export const getProductModule = (entityType: ProductEntityType): ProductModuleConfig | undefined => products.get(entityType);

/** Every module's email templates by name. */
export const getEmailTemplates = (): ReadonlyMap<string, AnyEmailTemplateDef> => emailTemplates;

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
