// review:unreviewed

import { persistAttachments } from '~/modules/attachment/helpers/persist-attachments';
import type { EditorMedia } from '~/modules/common/blocknote/types';
import { channelPlacement, type ProductHome } from '~/modules/entities/product-placement';

/**
 * Files of a product's document editor: an upload becomes a private attachment row homed where the product is. `draft`
 * while the product is unpublished or not created yet: its files stay the uploader's until the product publishes them.
 */
export function productEditorMedia(organizationId: string, home: ProductHome | null, draft: boolean): EditorMedia {
  return {
    organizationId,
    upload: {
      mediaMode: 'private-attachment',
      persist: (attachments) =>
        persistAttachments(attachments, { organizationId, homeIds: home ? channelPlacement(home.type, home.id) : undefined, draft }),
    },
  };
}
