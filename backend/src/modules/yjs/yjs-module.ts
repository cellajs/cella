// review status:unreviewed

import { appConfig, type ProductEntityType } from 'shared';
import { defineBackendModule } from '#/lib/module';
import { type MutationHandler, onMutation } from '#/lib/mutation-bus';
import { yjsMaterializeWindow } from '#/modules/yjs/helpers/materialize-window';
import { recordYjsOutsideWrite } from '#/modules/yjs/operations/record-outside-write';
import { requireMaterializeWindow } from '#/modules/yjs/operations/require-materialize-window';
import { retireYjsDocuments } from '#/modules/yjs/operations/retire-yjs-documents';
import { yjsHandlers } from '#/modules/yjs/yjs-handlers';
import { getYjsMaterializer } from '#/modules/yjs/yjs-materializers';

/**
 * Records each description written outside the relay into its document.
 * The relay's write records nothing for its window's row; any other row written inside the window is an outside write.
 */
const recordOnUpdate =
  (entityType: ProductEntityType): MutationHandler<`${ProductEntityType}.updated`> =>
  async (ctx, { after = [], changedFields = [] }) => {
    if (!getYjsMaterializer(entityType)) return;
    // The bus runs handlers in the write's transaction, after its UPDATE.
    await requireMaterializeWindow(ctx, { entityType, rows: after });
    const relayEntityId = yjsMaterializeWindow.getStore()?.entityId;
    const written = after.filter((row, index) => row.id !== relayEntityId && changedFields[index]?.includes('description'));
    await recordYjsOutsideWrite(ctx, { entityType, rows: written });
  };

const retireOnDelete =
  (entityType: ProductEntityType): MutationHandler<`${ProductEntityType}.deleted`> =>
  async (ctx, { before = [] }) => {
    if (!getYjsMaterializer(entityType)) return;
    await retireYjsDocuments(ctx, { entityType, entityIds: before.map(({ id }) => id) });
  };

defineBackendModule({
  name: 'yjs',
  maintainer: 'cella',
  packages: ['backend'],
  description: `Endpoints for Yjs collaborative editing support: a short-lived token per entity for the Yjs relay,
    and pull and push routes that carry a document's updates through the API while the relay is out of reach. The
    relay's materialize route, which saves the merged collaborative document to its entity, is served on the internal
    listener only.`,
  routes: [{ path: '/tenants/:tenantId/organizations/:organizationId/yjs', app: yjsHandlers }],
});

for (const entityType of appConfig.productEntityTypes) {
  onMutation(`${entityType}.updated`, recordOnUpdate(entityType));
  onMutation(`${entityType}.deleted`, retireOnDelete(entityType));
}
