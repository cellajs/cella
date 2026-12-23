// review:unreviewed

import { TrashIcon } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AnnotationLayer } from '~/modules/common/annotator/annotation-layer';
import type { AnnotatorTool } from '~/modules/common/annotator/annotator';
import { AnnotatorSelectionActions, AnnotatorToolbar, AnnotatorUndo, useAnnotator } from '~/modules/common/annotator/annotator-controls';
import { openConfirm } from '~/modules/common/confirm/open-confirm';
import { toaster } from '~/modules/common/toaster/toaster';
import { Button } from '~/modules/ui/button';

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
  /** The dialog's title, the file's icon and name as the viewer shows them. */
  title: ReactNode;
  tool: AnnotatorTool;
  keep: PictureEdit['keep'];
  onLeave: () => void;
}

/**
 * The viewer's edit mode, in the place of the slide it edits: the title, Undo, Discard and Save changes above the picture, and below
 * it Rotate right for a crop or the drawing tools with the picked tool's options. `data-carousel-hold` keeps the carousel's drags and
 * arrow keys off it.
 */
export function AnnotateMode({ title, picture, layer, tool, keep, onLeave }: AnnotateModeProps) {
  const { t } = useTranslation();
  const discardRef = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);

  // Leaving drops what was drawn for good: with something drawn, it asks first.
  const leave = (dirty: boolean) => {
    // Saving is on its way: the edited picture takes the file's place whatever is pressed now
    if (saving) return;
    if (!dirty || !discardRef.current) return onLeave();
    openConfirm(discardRef.current, {
      id: 'discard-picture-edit',
      title: t('c:confirm.discard_changes'),
      label: 'c:discard',
      variant: 'destructive',
      icon: TrashIcon,
      cancelLabel: 'c:keep_editing',
      allowOffline: true,
      align: 'end',
      onConfirm: onLeave,
    });
  };

  const { containerRef, annotator, state } = useAnnotator(picture, { layer, tool, onEscape: leave });

  const save = () => {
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
      {/* touch-none: a pinch on the header would zoom the page with the dialog in it. With the carousel's p-2, the bar sits where the
          viewer's header is and the picture as far below it */}
      <div className="flex touch-none items-center gap-2 px-1 pt-1 pb-2">
        {title}
        <span className="grow" />
        {/* A finger's 44 px Undo reaches past the row: the row keeps the viewer's height, and Discard and Save changes its place */}
        {annotator && state && <AnnotatorUndo annotator={annotator} state={state} className="-my-1 pointer-coarse:-my-3" />}
        <Button ref={discardRef} variant="outline" size="xs" className="-my-1" disabled={saving} onClick={() => leave(!!annotator?.isDirty())}>
          {t('c:discard')}
        </Button>
        <Button size="xs" className="-my-1 px-4" loading={saving} disabled={!annotator} onClick={save}>
          {t('c:save_changes')}
        </Button>
      </div>

      <div ref={containerRef} className="min-h-0 flex-1" />

      <div className="flex touch-none justify-center pt-2 pb-3">
        {annotator && state && (
          <>
            <AnnotatorToolbar annotator={annotator} state={state} />
            <AnnotatorSelectionActions annotator={annotator} state={state} />
          </>
        )}
      </div>
    </div>
  );
}
