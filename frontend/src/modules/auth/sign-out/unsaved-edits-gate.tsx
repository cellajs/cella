// review:unreviewed

import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useUnsavedCount } from '~/modules/auth/sign-out/use-unsaved-count';
import { Button } from '~/modules/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/modules/ui/dialog';

interface UnsavedEditsGateProps {
  /** Receives the live count: undefined until it is known, zero once nothing would be discarded. */
  onChange: (count: number | undefined) => void;
  /** Whether the dialog may show; it shows only while something is unsaved. */
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Loaded lazily by the sign-out page: it pulls in the Yjs connections and editor chunk the auth pages never load. */
export function UnsavedEditsGate({ onChange, open, onConfirm, onCancel }: UnsavedEditsGateProps) {
  const { t } = useTranslation();
  const count = useUnsavedCount();
  useEffect(() => onChange(count), [count, onChange]);

  if (!open || !count) return null;

  return (
    <Dialog open onOpenChange={(nextOpen) => !nextOpen && onCancel()}>
      <DialogContent className="sm:max-w-md">
        {/* Keep editing is the way out: the dialog has no close button */}
        <DialogHeader closeButton={false}>
          <DialogTitle>{t('c:confirm.sign_out_unsaved')}</DialogTitle>
        </DialogHeader>
        <DialogDescription>{t('c:sign_out_unsaved.text', { count })}</DialogDescription>
        <DialogFooter>
          <Button variant="secondary" onClick={onCancel}>
            {t('c:keep_editing')}
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            {t('c:sign_out_anyway')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
