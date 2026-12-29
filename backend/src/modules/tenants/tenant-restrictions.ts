// review:unreviewed

import {
  appConfig,
  type EntityType,
  hierarchy,
  type RestrictionCap,
  recordFromKeys,
  type TenantKind,
  type TenantKindConfig,
  tenantKindValues,
} from 'shared';
import { AppError } from '#/core/app-error';
import type { ActorContext } from '#/core/context';
import type { Restrictions } from '#/modules/tenants/tenants-schema';
import { applyMergePatch, type MergePatch } from '#/utils/merge-patch';

/** Quota keys beside the entity types; a new non-entity quota adds its key here. */
const otherQuotaKeys = ['serviceAccount', 'apiKey', 'ltiConnection'] as const;

type QuotaEntityType = Exclude<EntityType, 'organization'>;

type QuotaKey = QuotaEntityType | (typeof otherQuotaKeys)[number];

/** All valid tenant quota keys; organizations have no quota because each tenant holds one. */
export const quotaKeys: QuotaKey[] = [...hierarchy.allTypes.filter((type) => type !== 'organization'), ...otherQuotaKeys];

/** Default restrictions applied to any field omitted from a tenant's stored patch. */
export const defaultRestrictions = (): Restrictions => {
  // A missing quota fails the typecheck here: the config's own type cannot see the app's entity types.
  const quotas: Record<QuotaKey, RestrictionCap> = appConfig.defaultRestrictions.quotas;
  const { rateLimits, allowUnregisteredClients } = appConfig.defaultRestrictions;
  return { quotas: recordFromKeys(quotaKeys, (key) => quotas[key]), rateLimits: { ...rateLimits }, allowUnregisteredClients };
};

const withinCap = (cap: RestrictionCap, used: number): boolean => cap === 'unlimited' || used <= cap;

/** What a new tenant of `kind` stores: the kind's patch, which every read lays over the defaults. */
export const kindRestrictionsPatch = (kind: TenantKind): MergePatch<Restrictions> => {
  // Widen the literal config entry to the shared optional patch type.
  const kindConfig: TenantKindConfig = appConfig.tenantKinds[kind];
  return kindConfig.restrictions ?? {};
};

/** Tenant kinds included in admin listings when no kind filter is specified. */
export const listedTenantKinds = (): TenantKind[] => tenantKindValues.filter((kind) => appConfig.tenantKinds[kind].listed);

/** The kinds whose tenants the public counts include. */
export const countedTenantKinds = (): TenantKind[] => tenantKindValues.filter((kind) => appConfig.tenantKinds[kind].counted);

/**
 * Rejects a write exceeding the tenant's quota for `key`.
 * @throws AppError 403 `restrict_by_app` with `meta.resource`, `meta.quota`, and `entityType` for entity keys.
 */
export const requireTenantQuota = (ctx: ActorContext, key: QuotaKey, existing: number, adding = 1): void => {
  const quota = ctx.var.tenant.restrictions.quotas[key];
  if (withinCap(quota, existing + adding)) return;
  const entityType = hierarchy.allTypes.find((type) => type === key);
  throw new AppError(403, 'restrict_by_app', 'warn', { ...(entityType && { entityType }), meta: { resource: key, quota } });
};

/**
 * Rejects invitations in tenant kinds that disallow inviting external users (e.g., demo).
 * @throws AppError 403 `restrict_by_tenant_kind` with `meta.kind`.
 */
export const requireTenantInvites = ({ kind }: { kind: TenantKind }): void => {
  if (appConfig.tenantKinds[kind].invitations) return;
  throw new AppError(403, 'restrict_by_tenant_kind', 'warn', { meta: { resource: 'invitation', kind } });
};

/**
 * Rejects a new organization slug in a demo, which anyone takes: it would hold real names and reveal the taken ones.
 * @throws AppError 403 `restrict_by_tenant_kind` with `meta.kind`.
 */
export const requireTenantSlugChange = ({ kind }: { kind: TenantKind }): void => {
  if (kind !== 'demo') return;
  throw new AppError(403, 'restrict_by_tenant_kind', 'warn', { meta: { resource: 'slug', kind } });
};

/**
 * Rejects share links in tenant kinds that disallow public pages; visitor reads enforce the same rule in `visitorTenantRead`.
 * @throws AppError 403 `restrict_by_tenant_kind` with `meta.kind`.
 */
export const requireTenantShareLinks = ({ kind }: { kind: TenantKind }): void => {
  if (appConfig.tenantKinds[kind].shareLinks) return;
  throw new AppError(403, 'restrict_by_tenant_kind', 'warn', { meta: { resource: 'public', kind } });
};

/** Stored restrictions laid over the current defaults: a row gains the fields it predates or a patch removed. */
export const normalizeRestrictions = (stored?: MergePatch<Restrictions> | null): Restrictions => applyMergePatch(defaultRestrictions(), stored ?? {});
