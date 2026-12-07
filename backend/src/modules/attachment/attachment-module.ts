import { defineBackendModule } from '#/lib/module';
import { attachmentHandlers } from '#/modules/attachment/attachment-handlers';
import { attachmentTags } from '#/modules/attachment/attachment-routes';
import { attachmentVisitorView } from '#/modules/attachment/attachment-visitor-view';
import { getAttachmentPreviewOp } from '#/modules/attachment/operations/get-attachment-preview';
import { updateAttachmentOp } from '#/modules/attachment/operations/update-attachment';
import { publicAttachmentHandlers } from '#/modules/attachment/public-handlers';
import { shareHandlers, visitorHandlers } from '#/modules/entities/share-handlers';

defineBackendModule({
  name: 'attachments',
  owner: 'cella',
  scope: ['frontend', 'backend'],
  description: `Endpoints for managing file based attachments (such as images, PDFs, and documents) in an
    organization or one of its channels. Files are uploaded directly by the client, while the API registers their
    metadata, links the stored files and signs download URLs. The description is edited collaboratively and is a
    notification source for mentions.`,
  productEntity: 'attachment',
  yjsMaterializer: updateAttachmentOp,
  productShareLink: { preview: getAttachmentPreviewOp },
  visitorView: attachmentVisitorView,
  notifications: true,
  routes: [
    { path: '/tenants/:tenantId/organizations/:organizationId/attachments', app: attachmentHandlers },
    { path: '/tenants/:tenantId/organizations/:organizationId/attachments', app: shareHandlers('attachment', attachmentTags) },
    { path: '/public/tenants/:tenantId/organizations/:organizationId/attachments', app: publicAttachmentHandlers },
    { path: '/public/tenants/:tenantId/attachments', app: visitorHandlers('attachment', attachmentVisitorView, attachmentTags) },
  ],
});
