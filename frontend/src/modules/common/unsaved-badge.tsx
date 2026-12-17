// review:unreviewed

import { SquarePenIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useUnsavedStore } from '~/modules/common/form/unsaved-store';
import { Badge } from '~/modules/ui/badge';

/** Shows while the form with this id has unsaved values, also before that form mounts. */
export function UnsavedBadge({ title, formId }: { title: ReactNode; formId: string }) {
  const { t } = useTranslation();
  const unsaved = useUnsavedStore((state) => !!state.forms[formId]);
  return (
    <>
      {typeof title === 'string' ? <span>{title}</span> : title}
      {unsaved && (
        <Badge size="sm" soft className="ml-2 inline-flex gap-2">
          <SquarePenIcon className="size-3" />
          <span className="max-sm:sr-only">{t('c:unsaved_changes')}</span>
        </Badge>
      )}
    </>
  );
}
