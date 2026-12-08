import type { Access, ProductEntityType } from 'shared';
import type { ActorBinding } from '#/core/context';
import { type ReadRules, readScopeOf, readsNothing, readsWholeChannel } from '#/permissions/read-scope';
import type { StreamCatchupResponse } from '#/schemas/stream-schemas';

/** Catchup disclosure of an organization's frontier: `ok` proves full read coverage, `opaque` allows rows but no number, `forbidden` no route. */
export type ViewReadStatus = StreamCatchupResponse['views'][number]['status'];

/** Whether the organization's frontier of `entityType` may be shown, on the same scope resolution as collection reads. */
export function resolveViewReadStatus(
  access: Access<ActorBinding>,
  entityType: ProductEntityType,
  organizationId: string,
  rules?: ReadRules,
): ViewReadStatus {
  const scope = readScopeOf(access, entityType, organizationId, rules);
  // Only a read of the whole organization proves the frontier: a scope below it, home-only or with a row condition reads part of it.
  if (readsWholeChannel(scope, { organization: organizationId })) return 'ok';
  return readsNothing(scope) ? 'forbidden' : 'opaque';
}
