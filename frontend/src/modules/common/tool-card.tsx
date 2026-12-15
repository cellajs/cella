// review:unreviewed

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TKey } from '~/lib/i18n-locales';
import { UnsavedBadge } from '~/modules/common/unsaved-badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '~/modules/ui/card';
import { cn } from '~/utils/cn';

interface ToolCardProps {
  /** Without it the card has no header. */
  label?: TKey;
  /** Interpolated into the title as `resource`. */
  resource?: TKey;
  description?: ReactNode;
  /** The draft id of the form inside: the title shows the form's unsaved badge. */
  formId?: string;
  className?: string;
  children: ReactNode;
}

/** A settings section; below `sm` it drops the card chrome, like native settings pages. */
export function ToolCard({ label, resource, description, formId, className, children }: ToolCardProps) {
  const { t } = useTranslation();
  const title = label && t(label, { resource: resource ? t(resource) : '' });

  return (
    <Card className={cn('max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent', className)}>
      {title && (
        <CardHeader className="max-sm:px-0">
          <CardTitle level={2}>{formId ? <UnsavedBadge title={title} formId={formId} /> : title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
      )}
      <CardContent className="max-sm:px-0">{children}</CardContent>
    </Card>
  );
}
