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
  formId: string;
  resource: TKey;
  triggerRef: TriggerRef;
  /** `close` closes the sheet, for a form's `onSaved`. */
  children: (close: () => void) => ReactNode;
}

export function openEditSheet({ id, formId, resource, triggerRef, children }: OpenEditSheetOptions) {
  const title = i18n.t('c:edit_resource', { resource: i18n.t(resource) });
  const { create, remove } = sheeter.getState();

  create(
    <div className="container w-full">
      <ToolCard className="mb-20">{children(() => remove(id))}</ToolCard>
    </div>,
    { id, triggerRef, side: 'right', title: <UnsavedBadge title={title} formId={formId} /> },
  );
}
