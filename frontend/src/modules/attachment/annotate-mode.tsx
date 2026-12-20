// review:unreviewed

import { TrashIcon, XIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AnnotationLayer } from '~/modules/common/annotator/annotation-layer';
import type { AnnotatorTool } from '~/modules/common/annotator/annotator';
import {
  AnnotatorHistory,
  AnnotatorOptions,
  AnnotatorSelectionActions,
  AnnotatorTools,
  useAnnotator,
} from '~/modules/common/annotator/annotator-controls';
import { openConfirm } from '~/modules/common/confirm/open-confirm';
import { toaster } from '~/modules/common/toaster/toaster';
import { Button } from '~/modules/ui/button';
import { DialogTitle } from '~/modules/ui/dialog';

export interface OpenedPicture {
  /** The picture as it was before any edit. */
  picture: Blob;
  /** What an earlier edit drew on it, where the file still holds that. */
  layer?: AnnotationLayer;
}

export interface EditedPicture {
  blob: Blob;
  layer: AnnotationLayer;
}

/** How the viewer edits one picture: where it reads the picture from, and where the edited picture goes. */
export interface PictureEdit {
  /** @throws When the picture does not load, as offline without a copy on this device. */
  load: () => Promise<OpenedPicture>;
  /** Puts the edited picture in the file's place. */
  keep: (edited: EditedPicture) => Promise<void>;
}

interface AnnotateModeProps extends OpenedPicture {
  /** The file's name, which the dialog is titled with. */
  name: string;
  tool: AnnotatorTool;
  keep: PictureEdit['keep'];
  onLeave: () => void;
}

/**
 * The viewer's edit mode, in the place of the slide it edits: Cancel, the tools, Undo, Redo and Done above the picture,
 * and the picked tool's options below it. `data-carousel-hold` keeps the carousel's drags and arrow keys off it.
 */
export function AnnotateMode({ name, picture, layer, tool, keep, onLeave }: AnnotateModeProps) {
  const { t } = useTranslation();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);

  // Leaving drops what was drawn for good: with something drawn, it asks first.
  const leave = (dirty: boolean) => {
    // Done is on its way: the edited picture takes the file's place whatever is pressed now
    if (saving) return;
    if (!dirty || !cancelRef.current) return onLeave();
    openConfirm(cancelRef.current, {
      id: 'discard-picture-edit',
      title: t('c:confirm.discard_changes'),
      label: 'c:discard',
      variant: 'destructive',
      icon: TrashIcon,
      cancelLabel: 'c:keep_editing',
      allowOffline: true,
      align: 'start',
      onConfirm: onLeave,
    });
  };

  const { containerRef, annotator, state } = useAnnotator(picture, { layer, tool, onEscape: leave });

  const done = () => {
    if (!annotator) return;
    if (!annotator.isDirty()) return onLeave();
    setSaving(true);
    void annotator
      .save()
      .then(keep)
      .then(onLeave, (error) => {
        console.error('Failed to keep the edited picture:', error);
        toaster.error(t('c:file_not_replaced.text'));
        setSaving(false);
      });
  };

  return (
    <div data-carousel-hold className="flex h-full flex-col">
      {/* touch-none: a pinch on the header would zoom the page with the dialog in it */}
      <div className="flex touch-none flex-wrap items-center gap-x-2 gap-y-3 p-3">
        <DialogTitle className="sr-only">{t('c:edit_picture', { name })}</DialogTitle>
        <Button
          ref={cancelRef}
          variant="ghost"
          size="xs"
          className="-my-1 max-sm:w-8 max-sm:px-0"
          disabled={saving}
          onClick={() => leave(!!annotator?.isDirty())}
        >
          <XIcon className="size-5 sm:hidden" aria-hidden="true" />
          <span className="max-sm:sr-only">{t('c:cancel')}</span>
        </Button>
        <span className="grow" />
        {annotator && state && (
          <>
            {/* A phone shows the tools in a row of their own, under Cancel, Undo, Redo and Done */}
            <AnnotatorTools annotator={annotator} state={state} className="-my-1 max-sm:order-last max-sm:my-0 max-sm:w-full max-sm:justify-center" />
            <span aria-hidden="true" className="bg-border h-5 w-px max-sm:hidden" />
            <AnnotatorHistory annotator={annotator} state={state} className="-my-1" />
          </>
        )}
        <span className="grow max-sm:hidden" />
        <Button size="xs" className="-my-1 px-4" loading={saving} disabled={!annotator} onClick={done}>
          {t('c:done')}
        </Button>
      </div>

      <div ref={containerRef} className="min-h-0 flex-1" />

      {/* As tall as the options, also for a tool that takes none: the picture keeps its place when the tool changes */}
      <div className="flex min-h-14 items-start justify-center px-2 pb-3 pointer-coarse:min-h-17">
        {annotator && state && (
          <>
            <AnnotatorOptions annotator={annotator} state={state} />
            <AnnotatorSelectionActions annotator={annotator} state={state} />
          </>
        )}
      </div>
    </div>
  );
}
