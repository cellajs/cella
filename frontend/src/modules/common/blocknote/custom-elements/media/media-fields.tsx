// review:unreviewed

import { type PointerEvent as ReactPointerEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Attachment } from 'sdk';
import { attachmentIdOf } from 'shared/documents/text-from-block';
import { splitFileName } from 'shared/file-kind';
import { findAttachmentInCache, useAttachmentUpdateMutation } from '~/modules/attachment/query';
import { type MediaRenderProps, updateProps } from '~/modules/common/blocknote/custom-elements/media/media-props';
import { titleMaxLength } from '~/modules/common/blocknote/helpers/title-document';
import { useCan } from '~/modules/entities/use-can';
import { isComposingKey } from '~/utils/is-composing-key';

interface InlineFieldProps {
  label: string;
  value: string;
  onSave: (value: string) => void;
  onCancel: () => void;
}

function InlineField({ label, value, onSave, onCancel }: InlineFieldProps) {
  const [draft, setDraft] = useState(value);
  return (
    <input
      // biome-ignore lint/a11y/noAutofocus: the field mounts after the person chose to edit it
      autoFocus
      className="bn-file-field"
      aria-label={label}
      value={draft}
      maxLength={titleMaxLength}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => onSave(draft.trim())}
      onKeyDown={(event) => {
        // The editor around it commits and closes on these keys.
        event.stopPropagation();
        if (isComposingKey(event.nativeEvent)) return;
        if (event.key === 'Enter') onSave(draft.trim());
        if (event.key === 'Escape') onCancel();
      }}
    />
  );
}

interface NameFieldProps extends MediaRenderProps {
  onDone: () => void;
}

/** Also renames the file's attachment row when the cache holds it. */
function NameField({ block, editor, onDone }: NameFieldProps) {
  const { t } = useTranslation();
  const row = findAttachmentInCache(attachmentIdOf(block.props) ?? '');
  const { base } = splitFileName(block.props.name);
  const rename = (name: string) => {
    const renamed = !!name && !!editor.getBlock(block.id);
    // Keeps the extension as written, with its dot and case.
    if (renamed) editor.updateBlock(block.id, { props: { name: `${name}${block.props.name.slice(base.length)}` } });
    onDone();
    return renamed;
  };
  const field = { label: t('c:name'), value: base, onCancel: onDone };
  return row ? <AttachmentNameField row={row} field={field} onRename={rename} /> : <InlineField {...field} onSave={rename} />;
}

interface AttachmentNameFieldProps {
  row: Attachment;
  field: Omit<InlineFieldProps, 'onSave'>;
  /** Renames the block; false when it wrote nothing (no name, or a block another client removed). */
  onRename: (name: string) => boolean;
}

function AttachmentNameField({ row, field, onRename }: AttachmentNameFieldProps) {
  const can = useCan();
  const update = useAttachmentUpdateMutation(row.tenantId, row.organizationId);
  const save = (name: string) => {
    // Any editor renames the block; only someone who may update the attachment renames its row.
    if (onRename(name) && name !== row.name && can('update', 'attachment', row)) update.mutate({ id: row.id, ops: { name } });
  };
  return <InlineField {...field} onSave={save} />;
}

export function ResizeHandles({ block, editor, onDrag }: MediaRenderProps & { onDrag: (width: number | undefined) => void }) {
  const start = (side: 'left' | 'right') => (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const handle = event.currentTarget;
    const startWidth = handle.parentElement?.clientWidth ?? 0;
    const startX = event.clientX;
    const maxWidth = editor.domElement?.firstElementChild?.clientWidth ?? Number.MAX_VALUE;
    let width = startWidth;
    handle.setPointerCapture(event.pointerId);

    const move = (moved: PointerEvent) => {
      const delta = side === 'left' ? startX - moved.clientX : moved.clientX - startX;
      width = Math.min(Math.max(startWidth + delta, 64), maxWidth);
      onDrag(width);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      onDrag(undefined);
      if (width !== startWidth) editor.updateBlock(block.id, { props: { previewWidth: width } });
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };

  return (
    <>
      <div className="bn-resize-handle" style={{ left: '4px' }} onPointerDown={start('left')} />
      <div className="bn-resize-handle" style={{ right: '4px' }} onPointerDown={start('right')} />
    </>
  );
}

export type EditedField = 'name' | 'caption' | null;

interface MediaFieldProps extends MediaRenderProps {
  editing: EditedField;
  onDone: () => void;
}

/** The field `editing` names, if any; a saved caption is written to the block. */
export function MediaField({ block, editor, editing, onDone }: MediaFieldProps) {
  const { t } = useTranslation();
  if (editing === 'name') return <NameField block={block} editor={editor} onDone={onDone} />;
  if (editing !== 'caption') return null;
  const save = (value: string) => {
    updateProps(editor, block.id, { caption: value });
    onDone();
  };
  return <InlineField label={t('c:caption')} value={block.props.caption} onSave={save} onCancel={onDone} />;
}
