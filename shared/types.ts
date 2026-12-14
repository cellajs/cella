// review:reviewed by:flipvanhaaren (2026-12-12, 605a5db5)

import type { hierarchy, roles } from './config/config.default.ts';
import { appConfig } from './src/config-builder/app-config.ts';
import type { MenuStructureItem } from './src/config-builder/types.ts';

export type EntityType = (typeof appConfig.entityTypes)[number];

export type ChannelEntityType = (typeof appConfig.channelEntityTypes)[number];

export type ChannelTypeBelowOrganization = Exclude<ChannelEntityType, 'organization'>;

/** User-generated content; no memberships are assigned on these. */
export type ProductEntityType = (typeof appConfig.productEntityTypes)[number];

/** Not entities, but activities are logged for them. */
export type ResourceType = (typeof appConfig.resourceTypes)[number];

export type SeenTrackedProductType = (typeof appConfig.seenTrackedProductTypes)[number];

/** A collaborative document: its entity, and the tenant its rows are stored and read under. */
export interface YjsDocKey {
  entityType: ProductEntityType;
  entityId: string;
  tenantId: string;
}

/** A document key plus its organization, which its rows carry and its token and HTTP routes check. */
export interface YjsDocRef extends YjsDocKey {
  organizationId: string;
}

type MenuStructureEntry = (typeof appConfig.menuStructure)[number];

export type MenuSection = MenuStructureItem<MenuStructureEntry['entityType'], NonNullable<MenuStructureEntry['nestedType']>>;

export const menuSections: readonly MenuSection[] = appConfig.menuStructure;

export type FederationKey = keyof typeof appConfig.federations & string;

/** Whether the key names a federation of `appConfig.federations`; this deployment may still lack its client. */
export const isFederationKey = (key: string | null): key is FederationKey => key !== null && Object.hasOwn(appConfig.federations, key);

export type UploadTemplateId = (typeof appConfig.uploadTemplateIds)[number];

export type Language = (typeof appConfig.languageCodes)[number];

export type UserFlags = typeof appConfig.defaultUserFlags;

export type OrganizationFlags = typeof appConfig.defaultOrganizationFlags;

export type OrganizationSetupConfig = typeof appConfig.defaultSetupConfig;

export type Theme = keyof typeof appConfig.theme.colors | 'none';

/** Log and error severities, most severe first. */
export const severityLevels = ['fatal', 'error', 'warn', 'info', 'debug', 'trace'] as const;
export type Severity = (typeof severityLevels)[number];

/** Aligned with HTTP methods, minus 'read'. */
export const activityActions = ['create', 'update', 'delete'] as const;
export type ActivityAction = (typeof activityActions)[number];

const activityVerbs = { create: 'created', update: 'updated', delete: 'deleted' } as const satisfies Record<ActivityAction, string>;
export type ActivityVerb = (typeof activityVerbs)[ActivityAction];

export const actionToVerb = (action: ActivityAction): ActivityVerb => activityVerbs[action];

/** A tracked change's event type, one namespace for the activity/CDC stream and the synchronous mutation bus. */
export type TrackedEventType = `${EntityType | ResourceType}.${ActivityVerb}`;

export const trackedEventTypes = [...appConfig.entityTypes, ...appConfig.resourceTypes].flatMap((type) =>
  activityActions.map((action): TrackedEventType => `${type}.${actionToVerb(action)}`),
);

export type TokenKind = (typeof appConfig.tokenKinds)[number];

export type EntityRole = (typeof roles.all)[number];

/** The roles the hierarchy declares for one channel, a subset of `EntityRole`. */
export type ChannelRoleOf<C extends ChannelEntityType> = (typeof hierarchy._roleMap)[C];

/** The organization's own roles, narrower than `EntityRole` in an app whose other channels declare more. */
export type OrganizationRole = ChannelRoleOf<'organization'>;

/** `EntityIdColumnKey<'organization'>` gives `'organizationId'`. */
export type EntityIdColumnKey<T extends EntityType> = (typeof appConfig.entityIdColumnKeys)[T];

/** Id-column keys of the entity types `TEntityType`, each of type `TValue`: the generic behind every channel id columns shape. */
export type EntityIdColumns<TEntityType extends EntityType, TValue> = { [T in TEntityType as EntityIdColumnKey<T>]: TValue };

type HierarchyParentMap = typeof hierarchy._parentMap;

/** `AncestorChannelType` in the hierarchy whose `_parentMap` is `TParentMap`. */
export type AncestorOf<TParentMap, TEntityType extends string> = TEntityType extends keyof TParentMap
  ? TParentMap[TEntityType] extends infer P extends string
    ? P | AncestorOf<TParentMap, P>
    : never
  : never;

/** Strict ancestor chain: `AncestorChannelType<'task'>` gives `'project' | 'organization'`. */
export type AncestorChannelType<E extends string> = AncestorOf<HierarchyParentMap, E>;

/** `HomeChannelType` in the hierarchy whose `_parentMap` is `TParentMap`. */
export type HomeChannelOf<TParentMap, TProductType extends string> = Exclude<AncestorOf<TParentMap, TProductType>, 'organization'>;

/** The channels below the organization a product row may be homed at: `HomeChannelType<'task'>` gives `'project'`. */
export type HomeChannelType<T extends ProductEntityType> = HomeChannelOf<HierarchyParentMap, T>;

type HierarchyNullableMap = typeof hierarchy._nullableMap;

/** `NullableAncestorType` in the hierarchy whose `_nullableMap` is `TNullableMap`. */
export type NullableAncestorOf<TNullableMap, TEntityType extends string> = TEntityType extends keyof TNullableMap ? TNullableMap[TEntityType] : never;

/** Variable-depth rows: `NullableAncestorType<'item'>` gives `'project' | 'courseSection'`. */
export type NullableAncestorType<E extends string> = NullableAncestorOf<HierarchyNullableMap, E>;

export type EntityActionType = (typeof appConfig.entityActions)[number];

/** A range read: the rows whose `seq` lies in (afterSeq, untilSeq]. A row CDC has not stamped holds a `seq` below 0. */
export interface SeqRange {
  afterSeq: number;
  untilSeq: number;
}
