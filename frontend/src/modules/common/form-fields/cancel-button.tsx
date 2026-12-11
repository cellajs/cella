// review status:unreviewed

import { useTranslation } from 'react-i18next';
import { Button, type ButtonProps } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface CancelButtonProps extends ButtonProps {
  /** False hides the button but keeps its space; in a `FormActions` row the submit button takes that space. */
  dirty: boolean;
}

/** Slides in and out in a `FormActions` row on a phone. */
export function CancelButton({ dirty, className, ...props }: CancelButtonProps) {
  const { t } = useTranslation();

  return (
    <div data-open={dirty || undefined} className="form-actions-reveal not-data-open:invisible">
      <div>
        <Button type="reset" variant="secondary" className={cn('shrink-0', !dirty && 'sm:in-data-form-actions:hidden', className)} {...props}>
          {t('c:cancel')}
        </Button>
      </div>
    </div>
  );
}
