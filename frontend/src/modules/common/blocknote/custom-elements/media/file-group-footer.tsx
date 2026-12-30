// review:unreviewed

import { useExtensionState } from '@blocknote/react';
import i18n from 'i18next';
import { DownloadIcon, PlusIcon, XIcon } from 'lucide-react';
import { useId } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { formatBytes } from 'shared/utils/format-bytes';
import { editorPropsExtension } from '~/modules/common/blocknote/custom-elements/media/editor-props-extension';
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
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';
import { setAddAt } from '~/modules/common/blocknote/uploads/media-uploads-extension';

interface FileGroupFooterProps {
  group: FileGroup;
  /** Scopes the group's run to its document; absent, the run belongs to this footer alone. */
  documentKey?: string;
  onDownload: (run: Pick<GroupDownloadOptions, 'signal' | 'onProgress'>) => Promise<void>;
  /** Opens the upload dialog for files after the group; without it nothing can be added. */
  onAdd?: () => void;
}

export function FileGroupFooter({ group, documentKey, onDownload, onAdd }: FileGroupFooterProps) {
  const { t } = useTranslation();
  const mountKey = useId();
  const { fileCount } = group;
  const linkCount = group.blockIds.length - fileCount;
  // A group's id is its first block's, which documents share: new collaborative documents start with the same block id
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
  const percent = run?.percent == null ? null : new Intl.NumberFormat(i18n.language, { style: 'percent' }).format(run.percent / 100);
  const label = !run
    ? t(fileCount > 1 ? 'c:download_all' : 'c:download')
    : percent
      ? t('c:stop_download_progress', { percent })
      : t('c:stop_resource', { resource: t('c:download') });
  return (
    <>
      <span className="bn-file-meta bn-file-group-summary">
        {[
          fileCount > 0 && t('c:resource_count', { count: fileCount, resource: t('c:file', { count: fileCount }) }),
          linkCount > 0 && t('c:resource_count', { count: linkCount, resource: t('c:link', { count: linkCount }) }),
          fileCount > 0 && group.size !== null && formatBytes(group.size),
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
      {onAdd && (
        <button type="button" className="bn-file-action" onClick={onAdd}>
          <PlusIcon className="size-4" />
          {t('c:add')}
        </button>
      )}
      {fileCount > 0 && (
        <button type="button" className="bn-file-action" aria-label={label} onClick={() => (run ? stop(run) : downloadAll())}>
          {run ? <XIcon className="size-4" /> : <DownloadIcon className="size-4" />}
          {percent && <span className="tabular-nums">{percent}</span>}
        </button>
      )}
    </>
  );
}

interface FileGroupFootersProps {
  editor: CustomBlockNoteEditor;
  canAdd: boolean;
  /** What a group's zip is called, without `.zip`. */
  zipName?: string;
  documentKey?: string;
}

export function FileGroupFooters({ editor, canAdd, zipName, documentKey }: FileGroupFootersProps) {
  const groups = useExtensionState(fileGroupExtension, { editor, selector: (state) => state.groups });
  const footers = useExtensionState(fileGroupExtension, { editor, selector: (state) => state.footers });
  const files = useExtensionState(editorPropsExtension, { editor, selector: (state) => state.files });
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
            files,
            { zipName, ...run },
          )
        }
        onAdd={canAdd ? () => setAddAt(editor, { blockId: lastId, look: 'tile' }) : undefined}
      />
    );
    return createPortal(footer, element, group.id);
  });
}
