// review:unreviewed

import { ChevronDownIcon, ChevronUpIcon, CircleAlertIcon, LoaderCircleIcon, Maximize2Icon } from 'lucide-react';
import type { MouseEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { maxTextFileBytes } from '~/modules/attachment/helpers/read-text';
import type { RefContext } from '~/modules/attachment/helpers/resolve-url';
import { FileContent } from '~/modules/common/blocknote/custom-elements/media/file-content';
import { FilePreview } from '~/modules/common/blocknote/custom-elements/media/file-preview';
import { FileKindIcon, FileNameAndSize } from '~/modules/common/blocknote/custom-elements/media/file-row';
import type { MediaBlockShape } from '~/modules/common/blocknote/custom-elements/media/media-props';
import {
  closeTextFile,
  holdTextFileScroll,
  openTextFile,
  openTextFileKey,
  useOpenTextFile,
} from '~/modules/common/blocknote/custom-elements/media/open-text-files';

interface TextFileRowProps {
  block: MediaBlockShape;
  files: RefContext;
  /** Tells the open files of two documents apart. */
  documentKey?: string;
  /** Opens the viewer, which a phone and a file past `maxTextFileBytes` open in; without it, every file opens in its box. */
  onFullScreen?: () => void;
  actions?: (open: boolean) => ReactNode;
  /** True in a mounted editor, where a code preview gets its colors. */
  live?: boolean;
}

/** A text file's row: a click opens the whole file where it stands, in a box that scrolls. */
export function TextFileRow({ block, files, documentKey, onFullScreen, actions, live = false }: TextFileRowProps) {
  const { t } = useTranslation();
  const isPhone = useBreakpointBelow('sm');
  const key = openTextFileKey(documentKey, block);
  const file = useOpenTextFile(key);
  const { name, mimeType, size, excerpt } = block.props;
  const isOpen = file?.status === 'open';
  const isLoading = file?.status === 'loading';
  const opensInBox = !onFullScreen || isOpen || (!isPhone && size <= maxTextFileBytes);

  // The read-only render sits in a card that starts editing on a click
  const onClick = (run: () => void) => (event: MouseEvent) => {
    event.stopPropagation();
    run();
  };
  const openInBox = () => void openTextFile(key, block.props, files);
  const toggle = () => {
    if (isOpen || isLoading) closeTextFile(key);
    else if (opensInBox) openInBox();
    else onFullScreen();
  };

  return (
    <div className="bn-file-row" data-opens data-open={isOpen || undefined}>
      <div className="bn-file-row-main">
        <FileKindIcon block={block} />
        <button
          type="button"
          className="bn-file-row-toggle"
          title={name}
          aria-expanded={opensInBox ? isOpen : undefined}
          aria-busy={isLoading || undefined}
          onClick={onClick(toggle)}
        >
          <FileNameAndSize block={block} />
        </button>
        {isOpen && onFullScreen && (
          <button type="button" className="bn-file-action" aria-label={t('c:full_screen')} onClick={onClick(onFullScreen)}>
            <Maximize2Icon className="size-4" />
          </button>
        )}
        {actions?.(isOpen)}
        {opensInBox && (
          <span className="bn-file-row-arrow" aria-hidden>
            {isLoading ? (
              <LoaderCircleIcon className="size-4 animate-spin" />
            ) : isOpen ? (
              <ChevronUpIcon className="size-4" />
            ) : (
              <ChevronDownIcon className="size-4" />
            )}
          </span>
        )}
      </div>
      {isOpen && (
        <section
          ref={holdTextFileScroll(key)}
          className="bn-file-row-content"
          aria-label={name}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region has to take keyboard focus.
          tabIndex={0}
          contentEditable={false}
        >
          <FileContent name={name} mimeType={mimeType} text={file.text} />
        </section>
      )}
      {!isOpen && excerpt && <FilePreview name={name} mimeType={mimeType} excerpt={excerpt} size={size} live={live} />}
      {file?.status === 'failed' && (
        <div className="bn-file-row-failed" role="status">
          <CircleAlertIcon className="text-destructive size-3.5 shrink-0" aria-hidden />
          {t('c:file_not_loaded')}
          <button type="button" className="bn-file-action" onClick={onClick(openInBox)}>
            {t('c:try_again')}
          </button>
        </div>
      )}
    </div>
  );
}
