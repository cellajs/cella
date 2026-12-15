// review:unreviewed

import { SquarePenIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useDraftStore } from '~/modules/common/form/draft-store';
import { Badge } from '~/modules/ui/badge';

/** Shows the badge while the form with this draft id holds a draft, a restored one before its form mounts too. */
export function UnsavedBadge({ title, formId }: { title?: ReactNode; formId: string }) {
  const { t } = useTranslation();
  const unsaved = useDraftStore((state) => !!state.forms[formId]);
  return (
    <>
      {typeof title === 'string' ? <span>{title}</span> : title}
      {unsaved && (
        <Badge size="sm" soft className="ml-2 inline-flex gap-2">
          <SquarePenIcon className="size-3" />
          <span className="max-sm:hidden">{t('c:unsaved_changes')}</span>
        </Badge>
      )}
    </>
  );
}
