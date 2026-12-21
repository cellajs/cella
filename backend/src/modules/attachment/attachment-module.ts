// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { attachmentHandlers, attachmentShareHandlers } from '#/modules/attachment/attachment-handlers';
import { attachmentTags } from '#/modules/attachment/attachment-routes';
import { attachmentSchema } from '#/modules/attachment/attachment-schema';
import { attachmentVisitorView } from '#/modules/attachment/attachment-visitor-view';
import { updateAttachmentOp } from '#/modules/attachment/operations/update-attachment';
import { shareHandlers, visitorHandlers } from '#/modules/entities/share-handlers';

defineBackendModule({
  name: 'attachments',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Endpoints for managing file-based attachments (images, PDFs, and documents) in an organization or
    channel. Clients upload files directly to storage while the API registers metadata, signs download URLs, and
    supports collaborative descriptions with mention notifications.`,
  product: { entityType: 'attachment', yjsMaterializer: updateAttachmentOp, notifications: {} },
  routes: [
    { path: '/tenants/:tenantId/organizations/:organizationId/attachments', app: attachmentHandlers },
    { path: '/tenants/:tenantId/organizations/:organizationId/attachments', app: shareHandlers('attachment', attachmentSchema, attachmentTags) },
    { path: '/share/tenants/:tenantId/attachments', app: visitorHandlers('attachment', attachmentVisitorView, attachmentTags) },
    { path: '/share/tenants/:tenantId/attachments', app: attachmentShareHandlers },
  ],
});
