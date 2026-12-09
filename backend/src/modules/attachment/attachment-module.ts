import { defineBackendModule } from '#/lib/module';
import { attachmentHandlers } from '#/modules/attachment/attachment-handlers';
import { attachmentTags } from '#/modules/attachment/attachment-routes';
import { attachmentSchema } from '#/modules/attachment/attachment-schema';
import { attachmentVisitorView } from '#/modules/attachment/attachment-visitor-view';
import { updateAttachmentOp } from '#/modules/attachment/operations/update-attachment';
import { shareHandlers, visitorHandlers } from '#/modules/entities/share-handlers';
import { registerNotificationSource } from '#/modules/notification/notification-sources';
import { registerYjsMaterializer } from '#/modules/yjs/yjs-materializers';

defineBackendModule({
  name: 'attachments',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Endpoints for managing file based attachments (such as images, PDFs, and documents) in an
    organization or one of its channels. Files are uploaded directly by the client, while the API registers their
    metadata, links the stored files and signs download URLs. The description is edited collaboratively and is a
    notification source for mentions.`,
  routes: [
    { path: '/tenants/:tenantId/organizations/:organizationId/attachments', app: attachmentHandlers },
    { path: '/tenants/:tenantId/organizations/:organizationId/attachments', app: shareHandlers('attachment', attachmentSchema, attachmentTags) },
    { path: '/public/tenants/:tenantId/attachments', app: visitorHandlers('attachment', attachmentVisitorView, attachmentTags) },
  ],
});

registerYjsMaterializer('attachment', updateAttachmentOp);
registerNotificationSource('attachment');
