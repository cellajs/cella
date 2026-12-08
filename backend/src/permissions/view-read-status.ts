import type { Access, ProductEntityType } from 'shared';
import type { ActorBinding } from '#/core/context';
import { type ReadRules, readGrantsOf, readsNothing, readsWholeChannel } from '#/permissions/read-grants';
import type { StreamCatchupResponse } from '#/schemas/stream-schemas';

/** Catchup disclosure of an organization's frontier: `ok` proves full read coverage, `opaque` allows rows but no number, `forbidden` no route. */
export type ViewReadStatus = StreamCatchupResponse['views'][number]['status'];

/** Whether the organization's frontier of `entityType` may be shown, from the same grants a list reads. */
export function resolveViewReadStatus(
  access: Access<ActorBinding>,
  entityType: ProductEntityType,
  organizationId: string,
  rules?: ReadRules,
): ViewReadStatus {
  const grants = readGrantsOf(access, entityType, organizationId, rules);
  // Only a read of the whole organization proves the frontier: a grant below it, home-only or with a row condition reads part of it.
  if (readsWholeChannel(grants, { organization: organizationId })) return 'ok';
  return readsNothing(grants) ? 'forbidden' : 'opaque';
}
