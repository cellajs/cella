// review:unreviewed

import { ArrowUpRightIcon, RotateCwSquareIcon, SquareIcon, Trash2Icon, TypeIcon, Undo2Icon } from 'lucide-react';
import { type PointerEvent, useEffect, useEffectEvent, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { TKey } from '~/lib/i18n-locales';
import { type AnnotationColor, type AnnotationSize, annotationColors } from '~/modules/common/annotator/annotation-layer';
import {
  type Annotator,
  type AnnotatorState,
  createAnnotator,
  type DrawTool,
  type AnnotatorOptions as EngineOptions,
} from '~/modules/common/annotator/annotator';
import { ScribbleIcon } from '~/modules/common/icons/scribble-icon';
import type { IconComponent } from '~/modules/common/icons/types';
import { PictureControlButton } from '~/modules/common/picture-control-button';
import { TooltipButton } from '~/modules/common/tooltip-button';
import { Button } from '~/modules/ui/button';
import { ButtonGroup } from '~/modules/ui/button-group';
import { cn } from '~/utils/cn';

const tools = [
  { tool: 'text', label: 'c:annotate_text', icon: TypeIcon, shortcut: 'T' },
  { tool: 'pen', label: 'c:annotate_pen', icon: ScribbleIcon, shortcut: 'P' },
  { tool: 'arrow', label: 'c:annotation_arrow', icon: ArrowUpRightIcon, shortcut: 'A' },
  { tool: 'box', label: 'c:annotation_box', icon: SquareIcon, shortcut: 'B' },
] as const satisfies { tool: DrawTool; label: TKey; icon: IconComponent; shortcut: string }[];

const nextColor = { red: 'blue', blue: 'green', green: 'red' } satisfies Record<AnnotationColor, AnnotationColor>;
const nextSize = { small: 'medium', medium: 'large', large: 'small' } satisfies Record<AnnotationSize, AnnotationSize>;
/** The size button shows a line as thick as the size draws. */
const lineHeights = { small: 'h-0.5', medium: 'h-1', large: 'h-1.5' } satisfies Record<AnnotationSize, string>;

/** An annotator mounted on `containerRef` for as long as `image` stays, and what its controls show; null until it is mounted. */
export function useAnnotator(image: Blob, { layer, tool, cropAspectRatio, onEscape }: Omit<EngineOptions, 'onChange'>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [annotator, setAnnotator] = useState<Annotator | null>(null);
  const [state, setState] = useState<AnnotatorState | null>(null);
  const takesEscape = !!onEscape;
  const leave = useEffectEvent((dirty: boolean) => onEscape?.(dirty));

  useEffect(() => {
    if (!containerRef.current) return;
    const created = createAnnotator(containerRef.current, image, {
      layer,
      tool,
      cropAspectRatio,
      onChange: setState,
      onEscape: takesEscape ? (dirty) => leave(dirty) : undefined,
    });
    setAnnotator(created);
    return () => {
      created.destroy();
      setAnnotator(null);
    };
  }, [image, layer, tool, cropAspectRatio, takesEscape]);

  return { containerRef, annotator, state };
}

interface ControlsProps {
  annotator: Annotator;
  state: AnnotatorState;
  className?: string;
}

/** Undo: out of steps it stays focusable, where `disabled` would drop the focus to the page. */
export function AnnotatorUndo({ annotator, state, className }: ControlsProps) {
  const { t } = useTranslation();

  return (
    <TooltipButton toolTipContent={t('c:undo')}>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t('c:undo')}
        aria-disabled={!state.canUndo || undefined}
        className={cn('aria-disabled:opacity-50 pointer-coarse:size-11', className)}
        onClick={state.canUndo ? annotator.undo : undefined}
      >
        <Undo2Icon className="size-5" aria-hidden="true" />
      </Button>
    </TooltipButton>
  );
}

/** A press on color or size leaves the focus in a label being typed: the on-screen keyboard stays, and the press restyles the label. */
const keepTyping = (state: AnnotatorState) => (state.typing ? (event: PointerEvent) => event.preventDefault() : undefined);

/**
 * One row under the picture. A crop takes Rotate right alone: Save changes keeps the crop and Discard drops it. Drawing takes the
 * four tools, then one color button and one size button, each stepping to the next of three on a press; a label takes an Invert
 * button in place of the color. A letter picks a tool while the picture has the focus.
 */
export function AnnotatorToolbar({ annotator, state }: ControlsProps) {
  const { t } = useTranslation();
  const color = t(`c:color_${state.color}`);
  const size = t(`c:size_${state.size}`);

  if (state.tool === 'crop')
    return (
      <PictureControlButton label={t('c:rotate_right')} className="shadow-xs" onClick={annotator.turn}>
        <RotateCwSquareIcon className="size-5" aria-hidden="true" />
      </PictureControlButton>
    );

  return (
    <fieldset aria-label={t('c:annotation_tools')} className="flex max-w-full min-w-0 items-center gap-2">
      <ButtonGroup className="min-w-0 shadow-xs">
        {tools.map(({ tool, label, icon: Icon, shortcut }) => (
          <PictureControlButton
            key={tool}
            data-tool={tool}
            label={t(label)}
            aria-pressed={state.tool === tool}
            aria-keyshortcuts={shortcut}
            className="aria-pressed:bg-muted"
            onClick={() => annotator.setTool(tool)}
          >
            <Icon className="size-5" aria-hidden="true" />
          </PictureControlButton>
        ))}
      </ButtonGroup>
      <ButtonGroup className="min-w-0 shadow-xs" onPointerDown={keepTyping(state)}>
        {state.styleType === 'label' ? (
          <PictureControlButton
            label={t(`c:annotation_label_${state.inverted ? 'dark' : 'light'}`)}
            onClick={() => annotator.setInverted(!state.inverted)}
          >
            {/* The white half is the label's fill: inverting turns the circle */}
            <span
              className={cn(
                'border-foreground/25 size-5 rounded-full border bg-linear-to-r from-white from-50% to-black to-50% bg-clip-padding transition-transform duration-200 motion-reduce:transition-none',
                state.inverted && 'rotate-180',
              )}
            />
          </PictureControlButton>
        ) : (
          <PictureControlButton label={t('c:annotation_color', { color })} onClick={() => annotator.setColor(nextColor[state.color])}>
            <span className="size-5 rounded-full" style={{ backgroundColor: annotationColors[state.color] }} />
          </PictureControlButton>
        )}
        <PictureControlButton label={t('c:annotation_size', { size })} onClick={() => annotator.setSize(nextSize[state.size])}>
          <span className={cn('bg-foreground w-5 rounded-full', lineHeights[state.size])} />
        </PictureControlButton>
      </ButtonGroup>
    </fieldset>
  );
}

/** Delete beside the selected shape, which the annotator keeps at the shape's corner. */
export function AnnotatorSelectionActions({ annotator, state }: ControlsProps) {
  const { t } = useTranslation();
  if (!state.selected) return null;

  return createPortal(
    <Button
      variant="outline"
      size="icon-xs"
      aria-label={t('c:delete')}
      className="shadow-floating absolute bottom-1.5 left-1.5 rounded-full"
      onClick={annotator.removeSelection}
    >
      <Trash2Icon className="size-4" aria-hidden="true" />
    </Button>,
    annotator.selectionSlot,
  );
}
