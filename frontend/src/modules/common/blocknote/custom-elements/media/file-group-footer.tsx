import { useExtensionState } from '@blocknote/react';
import i18n from 'i18next';
import { DownloadIcon, PlusIcon, XIcon } from 'lucide-react';
import { useId } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { formatBytes } from 'shared/utils/format-bytes';
import { downloadGroupFiles, type GroupDownloadOptions } from '~/modules/common/blocknote/custom-elements/media/file-group-download';
import {
  endGroupDownload,
  type GroupDownloadRun,
  setGroupDownloadPercent,
  startGroupDownload,
  useGroupDownloadStore,
} from '~/modules/common/blocknote/custom-elements/media/file-group-download-store';
import { fileGroupExtension } from '~/modules/common/blocknote/custom-elements/media/file-group-extension';
import type { FileGroup } from '~/modules/common/blocknote/custom-elements/media/file-groups';
import { setAddAt } from '~/modules/common/blocknote/custom-elements/media/media-uploads-extension';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';

interface FileGroupFooterProps {
  group: FileGroup;
  /** Scopes the group's run to its document; without one the run belongs to this footer alone. */
  documentKey?: string;
  onDownload: (run: Required<Pick<GroupDownloadOptions, 'signal' | 'onProgress'>>) => Promise<void>;
  /** Opens the upload dialog for files after the group; without it nothing can be added. */
  onAdd?: () => void;
}

/** Below a file group, a lone file's too: how many files it holds and their size, and its actions beside them. */
export function FileGroupFooter({ group, documentKey, onDownload, onAdd }: FileGroupFooterProps) {
  const { t } = useTranslation();
  const mountKey = useId();
  const count = group.blockIds.length;
  // A group's id is its first block's, which documents share: a new collaborative document starts with the same block id
  const runKey = `${documentKey ?? mountKey}:${group.id}`;
  const run = useGroupDownloadStore((state) => state.runs[runKey]);
  const downloadAll = () => {
    const { size } = group;
    const controller = new AbortController();
    startGroupDownload(runKey, { controller, percent: size ? 0 : null });
    // Whole percents: a chunk that moves none renders nothing
    const onProgress = (bytes: number) => setGroupDownloadPercent(runKey, controller, size ? Math.min(100, Math.floor((bytes / size) * 100)) : null);
    void onDownload({ signal: controller.signal, onProgress }).finally(() => endGroupDownload(runKey, controller));
  };
  // The button resets at once: the run ends only once its abort has settled
  const stop = ({ controller }: GroupDownloadRun) => {
    controller.abort();
    endGroupDownload(runKey, controller);
  };
  const percent = run?.percent == null ? null : new Intl.NumberFormat(i18n.resolvedLanguage, { style: 'percent' }).format(run.percent / 100);
  const label = !run ? t(count > 1 ? 'c:download_all' : 'c:download') : percent ? t('c:stop_download_progress', { percent }) : t('c:stop_download');
  return (
    <>
      <span className="bn-file-group-summary">
        {[t('c:file_count', { count }), group.size !== null && formatBytes(group.size)].filter(Boolean).join(' · ')}
      </span>
      {onAdd && (
        <button type="button" className="bn-file-action" onClick={onAdd}>
          <PlusIcon className="size-4" />
          {t('c:add')}
        </button>
      )}
      <button type="button" className="bn-file-action" aria-label={label} onClick={() => (run ? stop(run) : downloadAll())}>
        {run ? <XIcon className="size-4" /> : <DownloadIcon className="size-4" />}
        {percent && <span className="tabular-nums">{percent}</span>}
      </button>
    </>
  );
}

interface FileGroupFootersProps {
  editor: CustomBlockNoteEditor;
  /** Whether "Add" shows: the editor is editable and uploads. */
  canAdd: boolean;
  /** What a group's zip is called, without `.zip`. */
  zipName?: string;
  /** The document the groups belong to, which keys their runs. */
  documentKey?: string;
}

/** Each file group's footer in a mounted editor, rendered into the element its decoration put after the group. */
export function FileGroupFooters({ editor, canAdd, zipName, documentKey }: FileGroupFootersProps) {
  const groups = useExtensionState(fileGroupExtension, { editor, selector: (state) => state.groups });
  const footers = useExtensionState(fileGroupExtension, { editor, selector: (state) => state.footers });
  const media = useExtensionState(fileGroupExtension, { editor, selector: (state) => state.media });
  return groups.map((group) => {
    const element = footers.get(group.id);
    if (!element) return null;
    const lastId = group.blockIds[group.blockIds.length - 1];
    const footer = (
      <FileGroupFooter
        group={group}
        documentKey={documentKey}
        onDownload={(run) =>
          downloadGroupFiles(
            group.blockIds.flatMap((id) => editor.getBlock(id) ?? []),
            media,
            { zipName, ...run },
          )
        }
        onAdd={canAdd ? () => setAddAt(editor, lastId) : undefined}
      />
    );
    return createPortal(footer, element, group.id);
  });
}
