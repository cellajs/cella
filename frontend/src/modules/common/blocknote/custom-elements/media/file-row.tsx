// review:unreviewed

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { splitFileName } from 'shared/file-kind';
import { formatBytes } from 'shared/utils/format-bytes';
import { FilePreview } from '~/modules/common/blocknote/custom-elements/media/file-preview';
import { kindOf, type MediaBlockShape } from '~/modules/common/blocknote/custom-elements/media/media-props';
import { textFormatOf } from '~/modules/common/blocknote/helpers/text-file';
import { fileKindView } from '~/modules/common/file-placeholder';

interface FileProps {
  block: MediaBlockShape;
}

export function FileKindIcon({ block }: FileProps) {
  const { icon: Icon } = fileKindView(kindOf(block));
  return <Icon className="text-muted-foreground size-4 shrink-0" aria-hidden />;
}

/** The kind shows only where the name's extension does not tell it: a formatted paste is an `.html` file. */
export function FileNameAndSize({ block }: FileProps) {
  const { t } = useTranslation();
  const { name, mimeType, size, excerpt } = block.props;
  const isFormatted = textFormatOf(name, mimeType, excerpt)?.type === 'formatted';
  const kind = isFormatted ? t('c:file_kind_formatted_text') : !splitFileName(name).extension && t(fileKindView(kindOf(block)).label);
  return (
    <>
      <span className="bn-file-row-name">{name}</span>
      <span className="bn-file-meta">{[kind, size > 0 && formatBytes(size)].filter(Boolean).join(' · ')}</span>
    </>
  );
}

interface FileRowProps extends FileProps {
  /** Shown in place of the kind's icon. */
  state?: ReactNode;
  actions?: ReactNode;
  /** The upload's outcome, shown under the name. */
  note?: string;
  /** True in a mounted editor, where a code preview gets its colors. */
  live?: boolean;
}

/** A file's name, size and first lines in one box. `TextFileRow` is the row that opens. */
export function FileRow({ block, state, actions, note, live = false }: FileRowProps) {
  const { name, mimeType, size, excerpt } = block.props;
  return (
    <div className="bn-file-row">
      <div className="bn-file-row-main">
        {state ?? <FileKindIcon block={block} />}
        <span className="bn-file-row-title">
          <FileNameAndSize block={block} />
        </span>
        {actions}
      </div>
      {note && <span className="bn-file-meta bn-file-row-note">{note}</span>}
      {excerpt && <FilePreview name={name} mimeType={mimeType} excerpt={excerpt} size={size} live={live} />}
    </div>
  );
}
