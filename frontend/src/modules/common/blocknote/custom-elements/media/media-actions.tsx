import { useExtensionState } from '@blocknote/react';
import i18n from 'i18next';
import {
  CaptionsIcon,
  CodeXmlIcon,
  DownloadIcon,
  EllipsisVerticalIcon,
  PencilIcon,
  ScalingIcon,
  TableIcon,
  TextIcon,
  Trash2Icon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatBytes } from 'shared/utils/format-bytes';
import { useDownloader } from '~/hooks/use-downloader';
import type { TKey } from '~/lib/i18n-locales';
import { readTextUpTo } from '~/modules/attachment/helpers/read-text';
import { type RefContext, resolveOriginalFileUrl } from '~/modules/attachment/helpers/resolve-url';
import { fileGroupExtension } from '~/modules/common/blocknote/custom-elements/media/file-group-extension';
import { openAttachment } from '~/modules/common/blocknote/helpers/open-attachment';
import { blocksForText, putInBlocks, putInLimits, type TextFormat, textFormatOf } from '~/modules/common/blocknote/helpers/text-file';
import type { AnyBlockNoteEditor } from '~/modules/common/blocknote/types';
import { DropdownActionItem, DropdownActionSeparator } from '~/modules/common/dropdowner/dropdown-action-item';
import { dropdowner } from '~/modules/common/dropdowner/use-dropdowner';
import type { IconComponent } from '~/modules/common/icons/types';
import { toaster } from '~/modules/common/toaster/toaster';

interface FileRef {
  id: string;
  props: { url: string; name: string; attachmentId: string; mimeType: string; size: number; excerpt: string };
}

// One undo brings the file back. The download stops at the byte limit whatever size the block claims.
const putIn = async (editor: AnyBlockNoteEditor, { id, props }: FileRef, format: TextFormat, media: RefContext) => {
  const url = await resolveOriginalFileUrl(props, media);
  const response = url ? await fetch(url).catch(() => null) : null;
  const text = response?.ok ? await readTextUpTo(response, putInLimits.bytes).catch(() => null) : null;
  if (text === null) return void toaster.error(i18n.t('error:download_failed'));
  if (!editor.getBlock(id)) return;
  const refused = putInBlocks(editor, id, text === undefined ? undefined : blocksForText(editor, format, text, media));
  if (refused) toaster.error(i18n.t(refused === 'unbuildable' ? 'c:put_in_unbuildable' : 'c:put_in_too_large'));
};

const putInActions: Record<TextFormat['type'], { icon: IconComponent; label: TKey }> = {
  table: { icon: TableIcon, label: 'c:put_in_as_table' },
  code: { icon: CodeXmlIcon, label: 'c:put_in_as_code' },
  markdown: { icon: TextIcon, label: 'c:put_in_as_text' },
  formatted: { icon: TextIcon, label: 'c:put_in_as_text' },
  text: { icon: TextIcon, label: 'c:put_in_as_text' },
};

interface MediaActionsProps {
  block: FileRef;
  editor: AnyBlockNoteEditor;
  /** Opens the inline field for the file's name or its caption. */
  onEdit: (field: 'name' | 'caption') => void;
  /**
   * On a tile: a download button beside the menu, which hover or focus shows and a touch screen leaves to the menu. In a
   * group it is no Tab stop of its own: the menu holds Download too, and a long group would take three stops a file.
   */
  tile?: 'grouped' | 'lone';
}

/**
 * A file's own actions, on the file: the selection toolbar is off in some editors and absent on a phone. A text file
 * also offers to go into the document as blocks, the way back for pasted content the editor made a file of.
 */
export function MediaActions({ block, editor, onEdit, tile }: MediaActionsProps) {
  const { t } = useTranslation();
  const { download } = useDownloader();
  const media = useExtensionState(fileGroupExtension, { editor, selector: (state) => state.media });
  const editable = editor.isEditable;
  const format =
    editable && block.props.size <= putInLimits.bytes ? textFormatOf(block.props.name, block.props.mimeType, block.props.excerpt) : undefined;
  const putInAction = format && putInActions[format.type];

  const downloadFile = async () => {
    const url = await resolveOriginalFileUrl(block.props, media);
    if (url) await download(url, block.props.name);
    else toaster.error(t('error:download_failed'));
  };

  const openMenu = (trigger: HTMLButtonElement) => {
    let edit: 'name' | 'caption' | null = null;
    const { name, size } = block.props;
    dropdowner.getState().create(
      <>
        <DropdownActionItem icon={ScalingIcon} onSelect={() => void openAttachment(editor, block.id)}>
          {t('c:open')}
        </DropdownActionItem>
        <DropdownActionItem icon={DownloadIcon} onSelect={() => void downloadFile()}>
          {t('c:download')}
        </DropdownActionItem>
        {editable && (
          <>
            <DropdownActionSeparator />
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
        triggerId: `file-actions-${block.id}`,
        triggerRef: { current: trigger },
        align: 'end',
        kind: 'menu',
        lead: [name, size > 0 && formatBytes(size)].filter(Boolean).join(' · '),
        popupClassName: 'min-w-44',
        // The menu hands focus back to its trigger as it closes; a field mounted before that would lose its focus and save at once
        onClose: () => {
          if (edit) requestAnimationFrame(() => requestAnimationFrame(() => edit && onEdit(edit)));
        },
      },
    );
  };

  return (
    // A text file keeps its actions in view: "Put in" is the way back for pasted content the editor made a file of.
    <div className="bn-file-actions" data-pinned={!!format || undefined} contentEditable={false}>
      {format && putInAction && (
        <button type="button" className="bn-file-action" aria-label={t(putInAction.label)} onClick={() => void putIn(editor, block, format, media)}>
          <putInAction.icon className="size-4" />
          {/* A narrow row shows the short word, the kind's icon beside it: the file's name keeps the room */}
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
        aria-label={t('c:file_actions')}
        onClick={({ currentTarget }) => openMenu(currentTarget)}
      >
        <EllipsisVerticalIcon className="size-4" />
      </button>
    </div>
  );
}
