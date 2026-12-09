import { appConfig, type ProductEntityType } from 'shared';
import { type BackendModule, defineBackendModule } from '#/lib/module';
import type { MutationHandler } from '#/lib/mutation-bus';
import { yjsMaterializeWindow } from '#/modules/yjs/helpers/materialize-window';
import { requireDescriptionEditable } from '#/modules/yjs/operations/authorize-yjs-editor';
import { recordYjsOutsideWrite } from '#/modules/yjs/operations/record-outside-write';
import { requireMaterializeWindow } from '#/modules/yjs/operations/require-materialize-window';
import { retireYjsDocuments } from '#/modules/yjs/operations/retire-yjs-documents';
import { yjsHandlers } from '#/modules/yjs/yjs-handlers';
import { getYjsMaterializer } from '#/modules/yjs/yjs-materializers';

/**
 * Records each description written outside the relay into its document; 403 for a row its `yjsEditable` closes.
 * A batch runs that check per row before its dispatch (`writeEachRow`) and refuses the closed row alone.
 * The relay's write records nothing for its window's row; any other row written inside the window is an outside write.
 */
const recordOnUpdate =
  (entityType: ProductEntityType): MutationHandler<`${ProductEntityType}.updated`> =>
  async (ctx, { before = [], after = [], changedFields = [] }) => {
    if (!getYjsMaterializer(entityType)) return;
    // The bus runs handlers in the write's transaction, after its UPDATE.
    await requireMaterializeWindow(ctx, { entityType, rows: after });
    const relayEntityId = yjsMaterializeWindow.getStore()?.entityId;
    const written = after.flatMap((row, index) =>
      row.id !== relayEntityId && changedFields[index]?.includes('description') ? [{ row, index }] : [],
    );
    // A writer whose `before` image does not match the row is refused: the check reads no row again.
    for (const { row, index } of written) {
      const stored = before[index];
      await requireDescriptionEditable(ctx, entityType, stored?.id === row.id ? stored : undefined);
    }
    await recordYjsOutsideWrite(ctx, { entityType, rows: written.map(({ row }) => row) });
  };

const retireOnDelete =
  (entityType: ProductEntityType): MutationHandler<`${ProductEntityType}.deleted`> =>
  async (ctx, { before = [] }) => {
    if (!getYjsMaterializer(entityType)) return;
    await retireYjsDocuments(ctx, { entityType, entityIds: before.map(({ id }) => id) });
  };

const onMutation: NonNullable<BackendModule['onMutation']> = {};
for (const entityType of appConfig.productEntityTypes) {
  onMutation[`${entityType}.updated` as const] = recordOnUpdate(entityType);
  onMutation[`${entityType}.deleted` as const] = retireOnDelete(entityType);
}

defineBackendModule({
  name: 'yjs',
  maintainer: 'cella',
  packages: ['backend'],
  description: `Endpoints for Yjs collaborative editing support: a short-lived token per entity for the Yjs relay,
    and pull and push routes that carry a document's updates through the API while the relay is out of reach. The
    relay's materialize route, which saves the merged collaborative document to its entity, is served on the internal
    listener only.`,
  routes: [{ path: '/tenants/:tenantId/organizations/:organizationId/yjs', app: yjsHandlers }],
  onMutation,
});
