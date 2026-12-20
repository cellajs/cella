// review:unreviewed

import { Toolbar } from '@base-ui/react/toolbar';
import {
  ArrowUpRightIcon,
  CropIcon,
  EyeOffIcon,
  PencilIcon,
  Redo2Icon,
  RotateCwSquareIcon,
  SquareIcon,
  Trash2Icon,
  TypeIcon,
  Undo2Icon,
} from 'lucide-react';
import { type ComponentProps, type PointerEvent, useEffect, useEffectEvent, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { objectEntries } from 'shared/utils/object-keys';
import type { TKey } from '~/lib/i18n-locales';
import {
  type AnnotationColor,
  type AnnotationLayer,
  type AnnotationSize,
  annotationColors,
  annotationSizes,
} from '~/modules/common/annotator/annotation-layer';
import { type Annotator, type AnnotatorState, type AnnotatorTool, createAnnotator } from '~/modules/common/annotator/annotator';
import type { IconComponent } from '~/modules/common/icons/types';
import { Button } from '~/modules/ui/button';
import { SegmentedControl, SegmentedControlItem } from '~/modules/ui/segmented-control';
import { cn } from '~/utils/cn';

const tools = [
  { tool: 'crop', label: 'c:crop_and_rotate', icon: CropIcon, shortcut: 'C' },
  { tool: 'text', label: 'c:annotate_text', icon: TypeIcon, shortcut: 'T' },
  { tool: 'pen', label: 'c:annotate_pen', icon: PencilIcon, shortcut: 'P' },
  { tool: 'arrow', label: 'c:annotation_arrow', icon: ArrowUpRightIcon, shortcut: 'A' },
  { tool: 'box', label: 'c:annotation_box', icon: SquareIcon, shortcut: 'B' },
  { tool: 'hide', label: 'c:annotate_hide', icon: EyeOffIcon, shortcut: 'H' },
] as const satisfies { tool: AnnotatorTool; label: TKey; icon: IconComponent; shortcut: string }[];

const colorLabels = {
  white: 'c:color_white',
  black: 'c:color_black',
  red: 'c:color_red',
  yellow: 'c:color_yellow',
  green: 'c:color_green',
  blue: 'c:color_blue',
  orange: 'c:color_orange',
} satisfies Record<AnnotationColor, TKey>;

const sizes = {
  small: { label: 'c:size_small', dot: 'size-1.5' },
  medium: { label: 'c:size_medium', dot: 'size-2.5' },
  large: { label: 'c:size_large', dot: 'size-3.5' },
} satisfies Record<AnnotationSize, { label: TKey; dot: string }>;

const nextSize = { small: 'medium', medium: 'large', large: 'small' } satisfies Record<AnnotationSize, AnnotationSize>;

interface UseAnnotatorOptions {
  /** Read once, as the annotator opens. */
  layer?: AnnotationLayer;
  tool: AnnotatorTool;
  cropAspectRatio?: number;
  /** Called for an Escape that ends nothing in the annotator, with whether the layer changed; without it that Escape goes on to the dialog. */
  onEscape?: (dirty: boolean) => void;
}

/** An annotator mounted on `containerRef` for as long as `image` stays, and what its controls show; null until it is mounted. */
export function useAnnotator(image: Blob, { layer, tool, cropAspectRatio, onEscape }: UseAnnotatorOptions) {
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

/** A 32 px target with a pointer, 44 px under a finger, which a narrow phone makes no narrower than 32 px. */
const targetClassName = 'size-8 shrink-0 pointer-coarse:size-11 pointer-coarse:min-w-8 pointer-coarse:shrink';

function ToolbarButton({ label, icon: Icon, className, ...props }: { label: string; icon: IconComponent } & ComponentProps<typeof Toolbar.Button>) {
  return (
    <Toolbar.Button
      aria-label={label}
      title={label}
      render={<Button variant="ghost" size="icon-xs" />}
      className={cn(
        targetClassName,
        'aria-pressed:inset-ring-input aria-pressed:bg-muted aria-pressed:inset-ring data-disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <Icon className="size-5" aria-hidden="true" />
    </Toolbar.Button>
  );
}

/** The six tools: the arrow keys move between them, and a letter picks one while the picture has the focus. */
export function AnnotatorTools({ annotator, state, className }: ControlsProps) {
  const { t } = useTranslation();

  return (
    <Toolbar.Root aria-label={t('c:annotation_tools')} className={cn('flex items-center gap-1', className)}>
      {tools.map(({ tool, label, icon, shortcut }) => (
        <ToolbarButton
          key={tool}
          data-tool={tool}
          label={t(label)}
          icon={icon}
          aria-pressed={state.tool === tool}
          aria-keyshortcuts={shortcut}
          onClick={() => annotator.setTool(tool)}
        />
      ))}
    </Toolbar.Root>
  );
}

/** Undo and Redo: one that runs out of steps keeps the focus, where `disabled` would drop it to the page. */
export function AnnotatorHistory({ annotator, state, className }: ControlsProps) {
  const { t } = useTranslation();

  return (
    <Toolbar.Root aria-label={t('c:undo_and_redo')} className={cn('flex items-center gap-1', className)}>
      <ToolbarButton label={t('c:undo')} icon={Undo2Icon} disabled={!state.canUndo} onClick={annotator.undo} />
      <ToolbarButton label={t('c:redo')} icon={Redo2Icon} disabled={!state.canRedo} onClick={annotator.redo} />
    </Toolbar.Root>
  );
}

/** A press on the strip leaves the focus in a label being typed: the on-screen keyboard stays, and the pick recolours the label. */
const keepTyping = (state: AnnotatorState) => (state.typing ? (event: PointerEvent) => event.preventDefault() : undefined);

const stripClassName = 'bg-background/80 flex max-w-full items-center gap-0.5 rounded-full border p-1 shadow-xs backdrop-blur-xs';

function CropOptions({ annotator, state }: ControlsProps) {
  const { t } = useTranslation();

  return (
    <Toolbar.Root aria-label={t('c:crop_and_rotate')} className={cn(stripClassName, 'gap-1 rounded-lg')}>
      <Toolbar.Button render={<Button variant="ghost" size="xs" />} className="pointer-coarse:h-11" onClick={annotator.turn}>
        <RotateCwSquareIcon className="size-4" aria-hidden="true" />
        {t('c:rotate_right')}
      </Toolbar.Button>
      <SegmentedControl
        size="xs"
        aria-label={t('c:crop_shape')}
        className="pointer-coarse:h-10"
        value={state.square ? 'square' : 'free'}
        onValueChange={(value) => annotator.setSquare(value === 'square')}
      >
        <SegmentedControlItem value="free">{t('c:crop_free')}</SegmentedControlItem>
        <SegmentedControlItem value="square">{t('c:crop_square')}</SegmentedControlItem>
      </SegmentedControl>
      <Toolbar.Button
        render={<Button variant="ghost" size="xs" />}
        className="data-disabled:opacity-50 pointer-coarse:h-11"
        disabled={!state.cropped}
        onClick={annotator.resetCrop}
      >
        {t('c:reset')}
      </Toolbar.Button>
    </Toolbar.Root>
  );
}

/**
 * What the picked tool takes below the picture: the seven colours and three sizes of the selected shape or the next one,
 * or under the crop tool its turn, shape and reset. A crop held to an aspect ratio takes none of them.
 */
export function AnnotatorOptions({ annotator, state, lockedCrop = false }: ControlsProps & { lockedCrop?: boolean }) {
  const { t } = useTranslation();

  if (state.tool === 'crop') return lockedCrop ? null : <CropOptions annotator={annotator} state={state} />;
  if (!state.styled) return null;

  return (
    <Toolbar.Root aria-label={t('c:color_and_size')} className={stripClassName} onPointerDown={keepTyping(state)}>
      {objectEntries(annotationColors).map(([color, hex]) => (
        <Toolbar.Button
          key={color}
          aria-label={t(colorLabels[color])}
          aria-pressed={state.color === color}
          className={cn(targetClassName, 'group/swatch focus-effect flex items-center justify-center rounded-full')}
          onClick={() => annotator.setColor(color)}
        >
          <span
            className="ring-offset-background group-aria-pressed/swatch:ring-primary size-5 rounded-full ring-1 ring-black/15 group-aria-pressed/swatch:ring-2 group-aria-pressed/swatch:ring-offset-2 dark:ring-white/30"
            style={{ backgroundColor: hex }}
          />
        </Toolbar.Button>
      ))}
      <Toolbar.Separator className="bg-border mx-1 h-5 w-px shrink-0" />
      {/* One size button under a finger, which steps through the three: seven colours and three sizes at 44 px pass a phone's width */}
      <Toolbar.Button
        aria-label={t(sizes[state.size].label)}
        className={cn(targetClassName, 'focus-effect bg-secondary hidden items-center justify-center rounded-full pointer-coarse:flex')}
        onClick={() => annotator.setSize(nextSize[state.size])}
      >
        <span className={cn('bg-foreground rounded-full', sizes[state.size].dot)} />
      </Toolbar.Button>
      {annotationSizes.map((size) => (
        <Toolbar.Button
          key={size}
          aria-label={t(sizes[size].label)}
          aria-pressed={state.size === size}
          className={cn(
            targetClassName,
            'focus-effect aria-pressed:bg-secondary flex items-center justify-center rounded-full pointer-coarse:hidden',
          )}
          onClick={() => annotator.setSize(size)}
        >
          <span className={cn('bg-foreground rounded-full', sizes[size].dot)} />
        </Toolbar.Button>
      ))}
    </Toolbar.Root>
  );
}

/** Delete beside the selected shape, which the annotator keeps at the shape's corner. */
export function AnnotatorSelectionActions({ annotator, state }: ControlsProps) {
  const { t } = useTranslation();
  if (!state.selected) return null;

  return createPortal(
    <Button variant="outline" size="icon-xs" aria-label={t('c:delete')} className="shadow-floating rounded-full" onClick={annotator.removeSelection}>
      <Trash2Icon className="size-4" aria-hidden="true" />
    </Button>,
    annotator.selectionSlot,
  );
}
