// review:reviewed by:flipvanhaaren (2026-12-12, 605a5db5)

import { hierarchy, type roles } from './config/config.default.ts';
import { appConfig } from './src/config-builder/app-config.ts';
import type { MenuStructureItem } from './src/config-builder/types.ts';

export type EntityType = (typeof hierarchy.allTypes)[number];

export type ChannelEntityType = (typeof hierarchy.channelTypes)[number];

export type ChannelTypeBelowOrganization = Exclude<ChannelEntityType, 'organization'>;

/** User-generated content; no memberships are assigned on these. */
export type ProductEntityType = (typeof hierarchy.productTypes)[number];

/** Not entities, but activities are logged for them. */
export type ResourceType = (typeof appConfig.resourceTypes)[number];

export type SeenTrackedProductType = (typeof appConfig.seenTrackedProductTypes)[number];

export type { YjsDocKey } from './src/documents/yjs-doc-key.ts';

type MenuStructureEntry = (typeof appConfig.menuStructure)[number];

export type MenuSection = MenuStructureItem<MenuStructureEntry['entityType'], NonNullable<MenuStructureEntry['nestedType']>>;

export const menuSections: readonly MenuSection[] = appConfig.menuStructure;

export type FederationKey = keyof typeof appConfig.federations & string;

/** Whether the key identifies a federation of `appConfig.federations`; this deployment may still lack its client. */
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

/** A change event's type, one namespace for the activity/CDC stream and the synchronous mutation bus. */
export type ChangeEventType = `${EntityType | ResourceType}.${ActivityVerb}`;

export const changeEventTypes = [...hierarchy.allTypes, ...appConfig.resourceTypes].flatMap((type) =>
  activityActions.map((action): ChangeEventType => `${type}.${actionToVerb(action)}`),
);

export type EntityRole = (typeof roles.all)[number];

/** The roles the hierarchy declares for one channel, a subset of `EntityRole`. */
export type ChannelRoleOf<C extends ChannelEntityType> = Extract<typeof hierarchy._channel, { name: C }>['role'];

/** The organization's own roles, narrower than `EntityRole` in an app whose other channels declare more. */
export type OrganizationRole = ChannelRoleOf<'organization'>;

/** `EntityIdColumnKey<'organization'>` gives `'organizationId'`. */
export type EntityIdColumnKey<T extends EntityType> = `${T}Id`;

/** Id-column keys of the entity types `TEntityType`, each of type `TValue`: the generic behind every channel id columns shape. */
export type EntityIdColumns<TEntityType extends EntityType, TValue> = { [T in TEntityType as EntityIdColumnKey<T>]: TValue };

type DeclaredEntity = typeof hierarchy._channel | typeof hierarchy._product;

type ParentOf<TDeclared, TEntityType extends string> = TDeclared extends { name: TEntityType; parent: infer P extends string } ? P : never;

/** `AncestorChannelType` in the hierarchy that declares `TDeclared`. */
export type AncestorOf<TDeclared, TEntityType extends string> = TEntityType extends string
  ? string extends ParentOf<TDeclared, TEntityType>
    ? string
    : ParentOf<TDeclared, TEntityType> | AncestorOf<TDeclared, ParentOf<TDeclared, TEntityType>>
  : never;

/** Strict ancestor chain: `AncestorChannelType<'task'>` gives `'project' | 'organization'`. */
export type AncestorChannelType<E extends string> = AncestorOf<DeclaredEntity, E>;

/** `RequiredAncestorIds` in the hierarchy that declares `TDeclared`; an injected one, whose names are plain `string`, requires none. */
export type RequiredAncestorIdsOf<TDeclared extends { name: string }, TEntityType extends string, TAll = TEntityType> = string extends
  | TEntityType
  | TDeclared['name']
  ? unknown
  : TEntityType extends string
    ? [TAll] extends [TEntityType]
      ? { readonly [T in AncestorOf<TDeclared, TEntityType> as `${T}Id`]: string | null }
      : unknown
    : never;

/**
 * Every ancestor id column of a row whose entity type is one literal: `RequiredAncestorIds<'task'>` gives `projectId` and `organizationId`.
 * It requires nothing for a union of types or a plain `string`: which columns such a row needs is known at runtime alone.
 */
export type RequiredAncestorIds<TEntityType extends string> = RequiredAncestorIdsOf<DeclaredEntity, TEntityType>;

/** `HomeChannelType` in the hierarchy that declares `TDeclared`. */
export type HomeChannelOf<TDeclared, TProductType extends string> = Exclude<AncestorOf<TDeclared, TProductType>, 'organization'>;

/** The channels below the organization a product row may be homed at: `HomeChannelType<'task'>` gives `'project'`. */
export type HomeChannelType<T extends ProductEntityType> = HomeChannelOf<DeclaredEntity, T>;

/** `NullableAncestorType` in the hierarchy that declares the products `TProduct`. */
export type NullableAncestorOf<TProduct extends { name: string; nullable: string }, TEntityType extends string> = Extract<
  TProduct,
  { name: TEntityType }
>['nullable'];

/** Variable-depth rows: `NullableAncestorType<'item'>` gives `'project' | 'courseSection'`. */
export type NullableAncestorType<E extends string> = NullableAncestorOf<typeof hierarchy._product, E>;

export type EntityActionType = (typeof appConfig.entityActions)[number];

/** A range fetch: the rows whose `seq` lies in (afterSeq, untilSeq]. A row CDC has not sequenced holds a `seq` below 0. */
export interface SeqRange {
  afterSeq: number;
  untilSeq: number;
}
