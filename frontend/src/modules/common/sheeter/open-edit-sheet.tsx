import i18n from 'i18next';
import type { ReactNode } from 'react';
import type { TKey } from '~/lib/i18n-locales';
import { CopyChip } from '~/modules/common/copy-chip';
import { sheeter, type TriggerRef } from '~/modules/common/sheeter/use-sheeter';
import { ToolCard } from '~/modules/common/tool-card';
import { UnsavedBadge } from '~/modules/common/unsaved-badge';
import { tw } from '~/utils/tw';

interface OpenEditSheetOptions {
  id: string;
  resource: TKey;
  /** Names the edited item under the title. */
  description?: ReactNode;
  /** An id people quote; a chip after the title copies it. */
  identifier?: string;
  triggerRef: TriggerRef;
  children: ReactNode;
  /** Titles the form card; its unsaved badge tracks the form whose `formContainerId` is `section.id`. */
  section?: { label: TKey; id: string };
  after?: ReactNode;
  className?: string;
}

/** Opens a right-side sheet that edits one resource, with an unsaved badge on the title or the section card. */
export function openEditSheet({
  id,
  resource,
  description,
  identifier,
  triggerRef,
  children,
  section,
  after,
  className = tw('container w-full'),
}: OpenEditSheetOptions) {
  const title = i18n.t('c:edit_resource', { resource: i18n.t(resource) });
  const cardClass = after ? 'mb-4' : 'mb-20';

  sheeter.getState().create(
    <div className={className}>
      <ToolCard label={section?.label} unsaved={!!section} id={section?.id} className={cardClass}>
        {children}
      </ToolCard>
      {after}
    </div>,
    {
      id,
      triggerRef,
      side: 'right',
      title,
      titleAside: identifier && <CopyChip value={identifier} />,
      description,
      // A sectioned sheet shows the badge on the section card
      titleContent: section ? undefined : <UnsavedBadge title={title} />,
    },
  );
}
