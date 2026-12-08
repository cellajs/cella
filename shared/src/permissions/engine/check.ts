import type { ChannelEntityType, EntityActionType, EntityType } from '../../../types.ts';
import { appConfig } from '../../config-builder/app-config.ts';
import type { EntityHierarchy } from '../../config-builder/entity-hierarchy.ts';
import { allActionsAllowed, allActionsDenied } from '../action-helpers.ts';
import { boundHostIdOf } from '../bound-rows.ts';
import { type ConditionActor, conditionRowOf, isRowCondition, matchesRowCondition } from '../row-conditions.ts';
import type { EntityActionPermissions, PolicyMatrix } from '../types.ts';
import { resolveHierarchy } from './resolve-hierarchy.ts';
import type { AccessMembership, PermissionCheckOptions, PermissionDecision, SubjectForPermission } from './types.ts';
import { validateMembership, validateSubject } from './validation.ts';

/** Memberships keyed by `${channelType}:${channelId}`. */
export type MembershipIndex<T extends AccessMembership> = Map<string, T[]>;

/** Permissions keyed by `${channelType}:${role}`. */
export type PolicyIndex = Map<string, EntityActionPermissions>;

/**
 * Validated indexes cached by array identity: membership updates replace arrays, so a stable
 * reference is safe to reuse and the WeakMap releases entries with them. Never mutate a
 * memberships array after passing it to a permission check.
 */
const membershipIndexMemo = new WeakMap<object, MembershipIndex<AccessMembership>>();

/** Memoized by input identity. */
export const getMembershipIndex = <T extends AccessMembership>(memberships: T[]): MembershipIndex<T> => {
  const cached = membershipIndexMemo.get(memberships);
  if (cached) return cached as MembershipIndex<T>;

  const index: MembershipIndex<T> = new Map();
  memberships.forEach((membership, i) => {
    validateMembership(membership, i);
    const key = `${membership.channelType}:${membership.channelId}`;
    const list = index.get(key) ?? [];
    list.push(membership);
    index.set(key, list);
  });
  membershipIndexMemo.set(memberships, index as MembershipIndex<AccessMembership>);
  return index;
};

/** Indexes one entity type's policies by channel type and role: the matrix's one reader, for the engine and the list scopes alike. */
export const buildPolicyIndex = (policies: PolicyMatrix, entityType: EntityType): PolicyIndex => {
  const index: PolicyIndex = new Map();
  const entityPolicies = policies[entityType] ?? [];
  for (const policy of entityPolicies) index.set(`${policy.channelType}:${policy.role}`, policy.permissions);
  return index;
};

/** Resolves a channel subject's own ID before consulting its ancestor IDs. */
export const getSubjectChannelId = (subject: SubjectForPermission, channelType: ChannelEntityType): string | null | undefined => {
  if (subject.entityType === channelType && subject.id) {
    return subject.id;
  }
  return subject.channelIds[channelType];
};

/**
 * Whether the subject is a draft row: false for a subject without a row (a create, or a place a question names) and for
 * a type that declares no drafts.
 * @throws Error when the type declares drafts and a row the server read lacks `publishedAt`: a narrowed select must not
 * read as published. A `served` subject without it reads as published.
 */
export const isDraftRow = (subject: SubjectForPermission, hierarchy: EntityHierarchy): boolean => {
  if (!subject.row || !hierarchy.canDraft(subject.entityType)) return false;
  const { publishedAt } = subject.row;
  if (publishedAt === undefined) {
    if (subject.served) return false;
    throw new Error(`[Permission] A ${subject.entityType} row without publishedAt: its type declares drafts, so every check selects it.`);
  }
  return publishedAt === null;
};

/** The product draft rule: a draft is its author's alone, system admins included, and missing to anyone else. */
export const hidesProductDraft = (subject: SubjectForPermission, actorId: string | undefined, hierarchy: EntityHierarchy): boolean =>
  hierarchy.isProduct(subject.entityType) && isDraftRow(subject, hierarchy) && (!actorId || subject.createdBy !== actorId);

/**
 * One subject's decision from prebuilt membership and policy indexes, reading memberships on `orderedChannels` (most
 * specific first). Named row conditions are matched against the subject's row fields. A product or `user` grant reaches
 * only rows homed at its channel unless `hierarchy.elevatedGrants` holds its `${channelType}:${role}`; a channel
 * subject counts every grant above it. A draft product decides as missing to all but its author; a draft channel to all
 * but a member of it and whoever may update it.
 */
export const checkWithIndices = <T extends AccessMembership>(
  membershipIndex: MembershipIndex<T>,
  policyIndex: PolicyIndex,
  subject: SubjectForPermission,
  orderedChannels: ChannelEntityType[],
  hierarchy: EntityHierarchy,
  options: PermissionCheckOptions,
): PermissionDecision<T> => {
  const { actorId, visitorViews, shareCode } = options;
  const primaryChannel = orderedChannels[0];
  if (primaryChannel === undefined) throw new Error(`[Permission] ${subject.entityType} has no channel to check`);

  const primaryChannelId = getSubjectChannelId(subject, primaryChannel);
  const primaryMemberships = primaryChannelId ? (membershipIndex.get(`${primaryChannel}:${primaryChannelId}`) ?? []) : [];
  const membership = primaryMemberships[0] ?? null;

  // A bound row reads where its host row reads, which this subject cannot tell: refused here, system admins included.
  if (boundHostIdOf(subject, options.productBindings) !== null) return { can: { ...allActionsDenied }, membership };
  if (hidesProductDraft(subject, actorId, hierarchy)) return { can: { ...allActionsDenied }, membership };
  if (options.isSystemAdmin === true) return { can: { ...allActionsAllowed }, membership };

  const can: Record<EntityActionType, boolean> = { ...allActionsDenied };
  const conditionRow = conditionRowOf(subject);
  const conditionActor: ConditionActor = { actorId, shareCode };

  // A product or `user` subject lies at a home channel; a channel subject is its own.
  const isHomedSubject = subject.entityType !== primaryChannel;
  const homeChannel = isHomedSubject ? orderedChannels.find((channelType) => getSubjectChannelId(subject, channelType)) : undefined;

  for (const channelType of orderedChannels) {
    if (hierarchy.getRoles(channelType).length === 0) {
      throw new Error(`[Permission] Channel "${channelType}" has no roles defined but is in hierarchy for ${subject.entityType}`);
    }

    const subjectChannelId = getSubjectChannelId(subject, channelType);
    if (!subjectChannelId) continue;

    for (const held of membershipIndex.get(`${channelType}:${subjectChannelId}`) ?? []) {
      const permissions = policyIndex.get(`${channelType}:${held.role}`);
      // Missing policy rows deny by default, like omitted actions.
      if (!permissions) continue;
      if (isHomedSubject && channelType !== homeChannel && !hierarchy.elevatedGrants.has(`${channelType}:${held.role}`)) continue;

      for (const action of appConfig.entityActions) {
        const policyValue = permissions[action];
        if (policyValue === 1 || (isRowCondition(policyValue) && matchesRowCondition(policyValue, conditionRow, conditionActor))) can[action] = true;
      }
    }
  }

  // A share widens only a visitor's read, of the one row whose code they present.
  if (visitorViews?.[subject.entityType] && matchesRowCondition('shared', conditionRow, conditionActor)) can.read = true;

  // A channel subject's primary memberships are those of the channel itself.
  if (!isHomedSubject && !membership && !can.update && isDraftRow(subject, hierarchy)) return { can: { ...allActionsDenied }, membership };
  return { can, membership };
};

/** One subject returns a `PermissionDecision`; an array returns a `Map` keyed by subject id, or `_idx:<position>` without one. */
export function getAllDecisions<T extends AccessMembership>(
  policies: PolicyMatrix,
  memberships: T[],
  subjects: SubjectForPermission,
  options?: PermissionCheckOptions,
): PermissionDecision<T>;
export function getAllDecisions<T extends AccessMembership>(
  policies: PolicyMatrix,
  memberships: T[],
  subjects: SubjectForPermission[],
  options?: PermissionCheckOptions,
): Map<string, PermissionDecision<T>>;
export function getAllDecisions<T extends AccessMembership>(
  policies: PolicyMatrix,
  memberships: T[],
  subjects: SubjectForPermission | SubjectForPermission[],
  options?: PermissionCheckOptions,
): PermissionDecision<T> | Map<string, PermissionDecision<T>> {
  const subjectArray = Array.isArray(subjects) ? subjects : [subjects];
  const results = new Map<string, PermissionDecision<T>>();
  // An empty batch decides nothing, so it validates no membership either.
  if (subjectArray.length === 0) return results;

  const { hierarchy, orderedChannels } = resolveHierarchy(options);
  subjectArray.forEach((subject, i) => {
    validateSubject(subject, i, hierarchy);
  });

  const membershipIndex = getMembershipIndex(memberships);
  const engineOptions = options ?? {};

  // Built once per entity type of the call: its policy index and the channels its memberships sit on.
  const perEntityType = new Map<EntityType, { policyIndex: PolicyIndex; channels: ChannelEntityType[] }>();
  const decide = (subject: SubjectForPermission): PermissionDecision<T> => {
    let indexes = perEntityType.get(subject.entityType);
    if (!indexes) {
      indexes = { policyIndex: buildPolicyIndex(policies, subject.entityType), channels: orderedChannels(subject.entityType) };
      perEntityType.set(subject.entityType, indexes);
    }
    return checkWithIndices(membershipIndex, indexes.policyIndex, subject, indexes.channels, hierarchy, engineOptions);
  };

  if (!Array.isArray(subjects)) return decide(subjects);

  subjects.forEach((subject, i) => {
    results.set(subject.id ?? `_idx:${i}`, decide(subject));
  });
  return results;
}
