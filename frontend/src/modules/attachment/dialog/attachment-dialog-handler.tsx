// review status:unreviewed

import { useMatch, useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect } from 'react';
import { AttachmentDialog } from '~/modules/attachment/dialog/attachment-dialog';
import {
  attachmentDialogOptions,
  attachmentDialogParam,
  attachmentUrlDialogId,
  clearAttachmentDialogSearch,
} from '~/modules/attachment/dialog/params';
import { dialoger } from '~/modules/common/dialoger/use-dialoger';
import { fallbackContentRef } from '~/utils/fallback-content-ref';

/** Opens the viewer while the URL holds an attachment id, and clears the id on close. */
export function AttachmentDialogHandler() {
  const navigate = useNavigate();
  const isOpen = useSearch({ strict: false, select: (s) => !!s[attachmentDialogParam] });
  const organizationId = useMatch({ from: '/_app/$tenantId/$organizationSlug', shouldThrow: false, select: (m) => m.context.organizationId });

  useEffect(() => {
    if (!isOpen) return;
    if (dialoger.getState().get(attachmentUrlDialogId)) return;

    const close = () => {
      navigate({ to: '.', replace: true, resetScroll: false, search: clearAttachmentDialogSearch });
    };

    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      dialoger.getState().create(
        <AttachmentDialog />,
        attachmentDialogOptions({
          id: attachmentUrlDialogId,
          triggerRef: fallbackContentRef,
          onClose: (isCleanup) => {
            if (isCleanup) return;
            // The URL holds the open state: removing the dialog at once, without its exit, keeps a re-open from flashing
            dialoger.getState().remove(attachmentUrlDialogId);
            close();
          },
        }),
      );
    });

    return () => {
      cancelled = true;
      dialoger.getState().remove(attachmentUrlDialogId, { isCleanup: true });
    };
  }, [isOpen, organizationId]);

  return null;
}
