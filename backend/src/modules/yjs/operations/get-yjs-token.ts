// review status:unreviewed

import type { ProductEntityType } from 'shared';
import type { OrgContext, UserContext } from '#/core/context';
import { signYjsToken } from '#/modules/yjs/helpers/sign-yjs-token';
import { authorizeYjsEditor } from '#/modules/yjs/operations/authorize-yjs-editor';

/** Signs a Yjs token for an entity the caller may edit. The relay trusts every claim: none comes from the query. */
export async function getYjsTokenOp(ctx: UserContext & OrgContext, params: { entityType: ProductEntityType; entityId: string }) {
  const doc = await authorizeYjsEditor(ctx, params);
  return { token: signYjsToken({ userId: ctx.var.user.id, ...doc }) };
}
