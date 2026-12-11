// review status:unreviewed

import { XIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useBreakpointAbove } from '~/hooks/use-breakpoints';
import { ContactForm, ContactMap, contactFormDialogId, useShowContactMap } from '~/modules/common/contact-form/contact-form';
import { ContactMethodRows } from '~/modules/common/contact-form/contact-methods';
import { dialoger, type TriggerRef } from '~/modules/common/dialoger/use-dialoger';
import { UnsavedBadge } from '~/modules/common/unsaved-badge';
import { Button } from '~/modules/ui/button';
import { DialogClose, DialogDescription, DialogHeader, DialogTitle } from '~/modules/ui/dialog';

/** Renders its own header: the map can reach the dialog's edges and carry the close button. */
function ContactDialog() {
  const { t } = useTranslation();
  const isLargeScreen = useBreakpointAbove('lg');
  const showMap = useShowContactMap();

  return (
    <div className="grid lg:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-4 lg:p-6">
        <DialogHeader sticky closeButton={!showMap}>
          <DialogTitle className="h-6 min-w-0 truncate leading-6">
            <UnsavedBadge title={t('c:contact_us')} />
          </DialogTitle>
        </DialogHeader>
        <DialogDescription>{t('c:contact_us.text')}</DialogDescription>
        <ContactForm />
        {!isLargeScreen && <ContactMethodRows className="mt-4" />}
      </div>
      {isLargeScreen && !showMap && <ContactMethodRows className="m-6 self-start" />}
      {showMap && (
        <div className="bg-accent relative overflow-hidden rounded-r-lg">
          <ContactMap />
          <DialogClose render={<Button variant="outline" size="icon-xs" />} className="absolute top-3 right-3 rounded-full shadow-sm">
            <XIcon className="size-4" />
            <span className="sr-only">{t('c:close')}</span>
          </DialogClose>
        </div>
      )}
    </div>
  );
}

export const contactFormHandler = (ref: TriggerRef) => {
  dialoger.getState().create(<ContactDialog />, {
    id: contactFormDialogId,
    triggerRef: ref,
    layout: 'page',
    className: 'sm:max-w-5xl lg:p-0',
  });
};
