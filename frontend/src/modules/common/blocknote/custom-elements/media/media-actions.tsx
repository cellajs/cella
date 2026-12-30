// review:unreviewed

import { useExtensionState } from '@blocknote/react';
import i18n from 'i18next';
import {
  CaptionsIcon,
  CodeXmlIcon,
  DownloadIcon,
  EllipsisVerticalIcon,
  LayoutGridIcon,
  Maximize2Icon,
  PencilIcon,
  ScalingIcon,
  TableIcon,
  TextCursorIcon,
  TextIcon,
  Trash2Icon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatBytes } from 'shared/utils/format-bytes';
import type { TKey } from '~/lib/i18n-locales';
import { loadFileText } from '~/modules/attachment/helpers/read-text';
import { type RefContext, resolveOriginalFileUrl } from '~/modules/attachment/helpers/resolve-url';
import { editorPropsExtension } from '~/modules/common/blocknote/custom-elements/media/editor-props-extension';
import { type MediaBlockShape, updateProps } from '~/modules/common/blocknote/custom-elements/media/media-props';
import { openAttachment } from '~/modules/common/blocknote/helpers/open-attachment';
import { blocksForText, putInBlocks, putInLimits } from '~/modules/common/blocknote/helpers/text-blocks';
import { type TextFormat, textFormatOf } from '~/modules/common/blocknote/helpers/text-file';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';
import { DropdownActionItem, DropdownActionSeparator } from '~/modules/common/dropdowner/dropdown-action-item';
import { dropdowner } from '~/modules/common/dropdowner/dropdowner-store';
import type { IconComponent } from '~/modules/common/icons/types';
import { toaster } from '~/modules/common/toaster/toaster';
import { useDownloader } from '~/modules/common/use-downloader';

const putInActions: Record<TextFormat['type'], { icon: IconComponent; label: TKey }> = {
  table: { icon: TableIcon, label: 'c:put_in_as_table' },
  code: { icon: CodeXmlIcon, label: 'c:put_in_as_code' },
  markdown: { icon: TextIcon, label: 'c:put_in_as_text' },
  formatted: { icon: TextIcon, label: 'c:put_in_as_text' },
  text: { icon: TextIcon, label: 'c:put_in_as_text' },
};

interface MediaActionsProps {
  block: MediaBlockShape;
  editor: CustomBlockNoteEditor;
  onEdit: (field: 'name' | 'caption') => void;
  /** On a tile: adds a download button, out of the Tab order when `grouped` (the menu holds Download too), and for a picture or a video the entry that changes its look. */
  tile?: 'grouped' | 'lone';
  /** True on the row of a text file that is open: its actions stay visible, and "Put in" is in the menu alone. */
  open?: boolean;
}

/** Actions on the file itself: the selection toolbar is off in some editors and absent on a phone. */
export function MediaActions({ block, editor, onEdit, tile, open = false }: MediaActionsProps) {
  const { t } = useTranslation();
  const { download } = useDownloader();
  const files = useExtensionState(editorPropsExtension, { editor, selector: (state) => state.files });
  const editable = editor.isEditable;
  const textFormat = textFormatOf(block.props.name, block.props.mimeType, block.props.excerpt);
  const format = editable && block.props.size <= putInLimits.bytes ? textFormat : undefined;
  const putInAction = format && putInActions[format.type];

  const downloadFile = () => download(resolveOriginalFileUrl(block.props, files), block.props.name);

  const openItem = !open && (
    <DropdownActionItem icon={textFormat ? Maximize2Icon : ScalingIcon} onSelect={() => void openAttachment(editor, block.id)}>
      {t(textFormat ? 'c:full_screen' : 'c:open')}
    </DropdownActionItem>
  );
  const putInItem = format && putInAction && (
    <DropdownActionItem icon={putInAction.icon} onSelect={() => void putIn(editor, block, format, files)}>
      {t(putInAction.label)}
    </DropdownActionItem>
  );
  const showsAsTile = block.props.look === 'tile';
  const lookItem = tile && (block.type === 'image' || block.type === 'video') && (
    <DropdownActionItem
      icon={showsAsTile ? TextCursorIcon : LayoutGridIcon}
      onSelect={() => updateProps(editor, block.id, { look: showsAsTile ? 'inline' : 'tile' })}
    >
      {t(showsAsTile ? 'c:show_in_text' : 'c:show_as_tile')}
    </DropdownActionItem>
  );

  const openMenu = (trigger: HTMLButtonElement) => {
    let edit: 'name' | 'caption' | null = null;
    const { name, size } = block.props;
    dropdowner.getState().create(
      <>
        {openItem}
        <DropdownActionItem icon={DownloadIcon} onSelect={() => void downloadFile()}>
          {t('c:download')}
        </DropdownActionItem>
        {putInItem}
        {editable && (
          <>
            <DropdownActionSeparator />
            {lookItem}
            <DropdownActionItem icon={PencilIcon} onSelect={() => (edit = 'name')}>
              {t('c:rename')}
            </DropdownActionItem>
            <DropdownActionItem icon={CaptionsIcon} onSelect={() => (edit = 'caption')}>
              {t('c:caption')}
            </DropdownActionItem>
            <DropdownActionItem icon={Trash2Icon} onSelect={() => editor.removeBlocks([block.id])}>
              {t('c:remove')}
            </DropdownActionItem>
          </>
        )}
      </>,
      {
        id: `file-actions-${block.id}`,
        triggerRef: { current: trigger },
        align: 'end',
        kind: 'menu',
        lead: [name, size > 0 && formatBytes(size)].filter(Boolean).join(' · '),
        popupClassName: 'min-w-44',
        // The menu returns focus to its trigger on close: a field mounted earlier would blur and save at once.
        onClose: () => {
          if (edit) requestAnimationFrame(() => requestAnimationFrame(() => edit && onEdit(edit)));
        },
      },
    );
  };

  return (
    <div className="bn-file-actions" data-pinned={open || undefined} contentEditable={false}>
      {!open && format && putInAction && (
        <button
          type="button"
          className="bn-file-action"
          data-put-in
          aria-label={t(putInAction.label)}
          onClick={() => void putIn(editor, block, format, files)}
        >
          <putInAction.icon className="size-4" />
          <span className="bn-file-action-label" data-length="long">
            {t(putInAction.label)}
          </span>
          <span className="bn-file-action-label" data-length="short">
            {t('c:put_in')}
          </span>
        </button>
      )}
      {tile && (
        <button
          type="button"
          className="bn-file-action"
          data-download
          tabIndex={tile === 'grouped' ? -1 : undefined}
          aria-label={t('c:download')}
          onClick={() => void downloadFile()}
        >
          <DownloadIcon className="size-4" />
        </button>
      )}
      <button
        type="button"
        className="bn-file-action"
        data-menu
        aria-label={t('c:resource_actions', { resource: t('c:file') })}
        onClick={({ currentTarget }) => openMenu(currentTarget)}
      >
        <EllipsisVerticalIcon className="size-4" />
      </button>
    </div>
  );
}

// One undo brings the file back. The download stops at the byte limit even when the block claims a smaller size.
async function putIn(editor: CustomBlockNoteEditor, { id, props }: MediaBlockShape, format: TextFormat, media: RefContext) {
  const text = await loadFileText(props, media, putInLimits.bytes);
  if (text === null) return void toaster.error(i18n.t('error:download_failed'));
  if (!editor.getBlock(id)) return;
  const rejected = putInBlocks(editor, id, text === undefined ? undefined : blocksForText(editor, format, text, media));
  if (rejected) toaster.error(i18n.t(rejected === 'unbuildable' ? 'c:put_in_unbuildable' : 'c:put_in_too_large'));
}
