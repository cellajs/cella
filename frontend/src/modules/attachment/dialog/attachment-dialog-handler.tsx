// review:unreviewed

import { useMatch, useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect } from 'react';
import { AttachmentDialog } from '~/modules/attachment/dialog/attachment-dialog';
import { attachmentDialogOptions, attachmentUrlDialogId, clearAttachmentDialogSearch } from '~/modules/attachment/dialog/params';
import { attachmentDialogParam } from '~/modules/attachment/search-params-schemas';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { lastTriggerRef } from '~/modules/common/overlay/trigger-focus';

/**
 * Opens the viewer while the URL holds an attachment id, and clears the id on close.
 * The dialog id stays one while the param is present: the carousel writes the param on every slide, and the dialog stays open.
 */
export function AttachmentDialogHandler() {
  const navigate = useNavigate();
  const isOpen = useSearch({ strict: false, select: (s) => !!s[attachmentDialogParam] });
  const organizationId = useMatch({ from: '/_app/@{$organizationSlug}', shouldThrow: false, select: (m) => m.context.organizationId });

  useEffect(() => {
    if (!isOpen) return;
    if (dialoger.getState().get(attachmentUrlDialogId)) return;

    const close = () => {
      void navigate({ to: '.', replace: true, resetScroll: false, search: clearAttachmentDialogSearch });
    };

    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      dialoger.getState().create(
        <AttachmentDialog />,
        attachmentDialogOptions({
          id: attachmentUrlDialogId,
          triggerRef: lastTriggerRef,
          onClose: (isCleanup) => {
            if (!isCleanup) close();
          },
        }),
      );
    });

    return () => {
      cancelled = true;
      dialoger.getState().remove(attachmentUrlDialogId, { isCleanup: true });
    };
  }, [isOpen, organizationId, navigate]);

  return null;
}
