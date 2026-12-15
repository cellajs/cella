// review:unreviewed

import i18n from 'i18next';
import type { ReactNode } from 'react';
import type { TKey } from '~/lib/i18n-locales';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { ToolCard } from '~/modules/common/tool-card';
import { UnsavedBadge } from '~/modules/common/unsaved-badge';

interface OpenEditSheetOptions {
  id: string;
  /** The draft id of the form in the sheet, whose unsaved badge the title shows. */
  formId: string;
  resource: TKey;
  triggerRef: TriggerRef;
  children: ReactNode;
}

/** Opens a right-side sheet that edits one resource, with an unsaved badge on the title. */
export function openEditSheet({ id, formId, resource, triggerRef, children }: OpenEditSheetOptions) {
  const title = i18n.t('c:edit_resource', { resource: i18n.t(resource) });

  sheeter.getState().create(
    <div className="container w-full">
      <ToolCard className="mb-20">{children}</ToolCard>
    </div>,
    { id, triggerRef, side: 'right', title: <UnsavedBadge title={title} formId={formId} /> },
  );
}
