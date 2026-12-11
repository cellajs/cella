// review status:unreviewed

import i18n from 'i18next';
import type { ReactNode } from 'react';
import type { TKey } from '~/lib/i18n-locales';
import { sheeter, type TriggerRef } from '~/modules/common/sheeter/use-sheeter';
import { ToolCard } from '~/modules/common/tool-card';
import { UnsavedBadge } from '~/modules/common/unsaved-badge';

interface OpenEditSheetOptions {
  id: string;
  resource: TKey;
  triggerRef: TriggerRef;
  children: ReactNode;
}

/** Opens a right-side sheet that edits one resource, with an unsaved badge on the title. */
export function openEditSheet({ id, resource, triggerRef, children }: OpenEditSheetOptions) {
  const title = i18n.t('c:edit_resource', { resource: i18n.t(resource) });

  sheeter.getState().create(
    <div className="container w-full">
      <ToolCard className="mb-20">{children}</ToolCard>
    </div>,
    { id, triggerRef, side: 'right', title: <UnsavedBadge title={title} /> },
  );
}
