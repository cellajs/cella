// review:unreviewed

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Attachment } from 'sdk';
import { describe, expect, it, vi } from 'vitest';

interface DeleteFormProps {
  onConfirm: () => void;
  allowOffline?: boolean;
  loading?: boolean;
}
const { shown, mutation } = vi.hoisted(() => ({
  shown: {} as { form?: DeleteFormProps },
  // A delete queued offline: its promise settles only once the network is back.
  mutation: { mutate: vi.fn(), mutateAsync: vi.fn(() => new Promise<never>(() => {})), isPending: false },
}));

vi.mock('~/modules/attachment/query', () => ({ useAttachmentDeleteMutation: () => mutation }));
// The mock renders no buttons: the test presses delete through the form's `onConfirm`.
vi.mock('~/modules/common/confirm/delete-form', () => ({
  DeleteForm: (props: DeleteFormProps) => {
    shown.form = props;
    return null;
  },
}));

const { DeleteAttachments } = await import('~/modules/attachment/delete-attachments');
const { OverlayCloseContext } = await import('~/modules/common/overlay/overlay-close');

const attachments = [{ id: 'att-1', tenantId: 'ten-1', organizationId: 'org-1' }] as Attachment[];

describe('DeleteAttachments', () => {
  it('deletes offline as its hook does: the form lets the press through, and the dialog closes without waiting for the server', async () => {
    const onDeleted = vi.fn();
    const close = vi.fn();
    renderToStaticMarkup(
      createElement(
        OverlayCloseContext,
        { value: { close, back: vi.fn(), surface: 'popup' } },
        createElement(DeleteAttachments, { attachments, onDeleted }),
      ),
    );

    expect(shown.form?.allowOffline).toBe(true);
    shown.form?.onConfirm();
    await Promise.resolve();

    expect(close).toHaveBeenCalledTimes(1);
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });
});
