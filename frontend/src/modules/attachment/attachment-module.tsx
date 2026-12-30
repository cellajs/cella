// review:unreviewed

import { PaperclipIcon } from 'lucide-react';
import { appConfig, isSwitchOn } from 'shared';
import { defineFrontendModule } from '~/lib/module';
import { attachmentBundleSection } from '~/modules/attachment/bundle-section';
import { attachmentDialogParam } from '~/modules/attachment/search-params-schemas';
import { lazyNamed } from '~/utils/lazy-named';
import '~/modules/attachment/offline/offline-files-store';
// Also registers the mutation defaults before the cache restore: a queued attachment mutation replays after a reload
import { attachmentsCanonicalOptions } from '~/modules/attachment/query';

const OfflineFilesPreference = lazyNamed(() => import('~/modules/attachment/offline/offline-files-preference'), 'OfflineFilesPreference');
const OfflineFilesIndicator = lazyNamed(() => import('~/modules/attachment/offline/offline-files-preference'), 'OfflineFilesIndicator');
const AttachmentVisitorView = lazyNamed(() => import('~/modules/attachment/attachment-visitor-view'), 'AttachmentVisitorView');

defineFrontendModule({
  name: 'attachments',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: 'UI for managing file attachments, images, PDFs, and documents linked to entities.',
  // `appConfig.memberCountProductTypes` decides which products get a per-member stat column; this sets its icon.
  // A notification opens the dialog through `deepLinkParam`, the param `attachmentsRouteSearchParamsSchema` declares.
  product: {
    entityType: 'attachment',
    memberStatIcon: PaperclipIcon,
    deepLinkParam: attachmentDialogParam,
    bundleSection: attachmentBundleSection,
    backgroundFill: ({ organizationId, channelType }) =>
      channelType === 'organization' ? attachmentsCanonicalOptions({ organizationId }) : undefined,
    visitorView: AttachmentVisitorView,
  },
  tools:
    appConfig.localBlobStorage.enabled && isSwitchOn({ product: 'attachment' })
      ? [
          {
            slot: 'account.preferences',
            id: 'offline-files',
            label: 'c:offline_files',
            render: () => <OfflineFilesPreference />,
            indicator: () => <OfflineFilesIndicator />,
          },
        ]
      : [],
});
