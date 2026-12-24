// review:unreviewed

import i18n from 'i18next';
import type { TKey } from '~/lib/i18n-locales';
import {
  type AnnotationColor,
  type AnnotationLayer,
  type AnnotationShape,
  type AnnotationSize,
  annotationLimits,
  keepInside,
  normalize,
  type Point,
  type Rect,
  rounded,
  type Turns,
  turnRect,
  turnShape,
} from '~/modules/common/annotator/annotation-layer';
import {
  decodePicture,
  flattenLayer,
  labelColorsOf,
  labelMetrics,
  labelSize,
  paintShapes,
  type TurnedPicture,
  turnPicture,
} from '~/modules/common/annotator/paint-annotations';
import { announce, prepareAnnouncement } from '~/modules/common/announce';

export type AnnotatorTool = 'crop' | 'text' | 'pen' | 'arrow' | 'box';

export type DrawTool = Exclude<AnnotatorTool, 'crop'>;
type DrawingTool = Exclude<DrawTool, 'text'>;
type TextShape = Extract<AnnotationShape, { type: 'text' }>;
type LabelStyle = Pick<TextShape, 'inverted' | 'size'>;
type DrawingStyle = Pick<Exclude<AnnotationShape, TextShape>, 'color' | 'size'>;

/** What a toolbar shows of an annotator. */
export interface AnnotatorState {
  tool: AnnotatorTool;
  /**
   * What color, `inverted` and size are of: the label being typed, else the selected shape, else the next shape the tool
   * draws. A label takes no color, a drawing is never inverted.
   */
  styleType: 'label' | 'drawing';
  color: AnnotationColor;
  inverted: boolean;
  size: AnnotationSize;
  canUndo: boolean;
  selected: boolean;
  typing: boolean;
}

export interface AnnotatorOptions {
  /** The shapes, turns and crop to open with. */
  layer?: AnnotationLayer;
  /** The crop tool, which the annotator keeps, or the drawing tool it opens on. */
  tool: AnnotatorTool;
  /** Width over height the crop holds, as an avatar's 1: the picture then opens with a crop and takes no turn. */
  cropAspectRatio?: number;
  /** Called at creation and whenever what a toolbar shows changes. */
  onChange: (state: AnnotatorState) => void;
  /** Called for an Escape that ends nothing here, with whether the layer changed; without it that Escape goes on to the dialog. */
  onEscape?: (dirty: boolean) => void;
}

export interface Annotator {
  /** Flattens the picture, its turns, shapes and crop into one file of the picture's own pixels. */
  save: () => Promise<{ blob: Blob; layer: AnnotationLayer }>;
  destroy: () => void;
  /** True while the layer differs from the one it opened with, a label being typed included. */
  isDirty: () => boolean;
  /** Another drawing tool for an annotator opened on one. */
  setTool: (tool: DrawTool) => void;
  /** Recolours the label being typed or the selected shape, or else the next shape of the tool. */
  setColor: (color: AnnotationColor) => void;
  /** Gives the label being typed, the selected label, or else the next label black fill with white words, or the reverse. */
  setInverted: (inverted: boolean) => void;
  setSize: (size: AnnotationSize) => void;
  /** A quarter turn clockwise, shapes and crop along with the picture. */
  turn: () => void;
  undo: () => void;
  removeSelection: () => void;
  /** Follows the selected shape's top right corner: a toolbar renders the shape's Delete into it. */
  selectionSlot: HTMLElement;
}

interface Snapshot {
  shapes: AnnotationShape[];
  turns: Turns;
  crop?: Rect;
}

/** A side or corner of a rectangle, by the direction it moves in. */
interface SideHandle {
  x: -1 | 0 | 1;
  y: -1 | 0 | 1;
}
type Handle = SideHandle | 'start' | 'end';

type Target = number | 'crop';

type Drag =
  | { type: 'draw'; tool: 'box' | 'arrow' | 'crop'; start: Point; end: Point }
  | { type: 'pen'; points: Point[] }
  | { type: 'place'; start: Point }
  | { type: 'move'; target: Target; start: Point; origin: Point; before: Snapshot; moved: boolean; wasSelected: boolean }
  | { type: 'resize'; target: Target; handle: Handle; before: Snapshot; moved: boolean };

interface Label {
  input: HTMLInputElement;
  /** The middle of the label's left end, in picture pixels. */
  at: Point;
  style: LabelStyle & { unit: number };
  /** The shape whose words it edits; null for a new label. */
  index: number | null;
}

const minDragPx = 4;
const stagePaddingPx = 16;
const handleRadiusPx = 5;
/** A crop corner's bracket arm, on screen. */
const bracketPx = 20;
/** The editing marks (handles, selection outlines, the crop frame): light over a dark edge, seen on any picture. */
const marks = { light: '#ffffff', dark: '#17171a', shade: 'rgb(0 0 0 / 0.45)' };
const minCropPx = 24;
/** A small picture shows at most this many times its own size. */
const maxFit = 4;
const maxZoom = 6;
const wheelZoomSensitivity = 0.01;
/** The font a label is typed in at least: a phone zooms the page for an input under 16 px. */
const minTypedFontPx = 16;
/** Pen points closer than this on screen are one point. */
const penStepPx = 2;

const nextTurn = { 0: 1, 1: 2, 2: 3, 3: 0 } satisfies Record<Turns, Turns>;
const corners: SideHandle[] = [
  { x: -1, y: -1 },
  { x: 1, y: -1 },
  { x: 1, y: 1 },
  { x: -1, y: 1 },
];
const sides: SideHandle[] = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
];

const shapeNouns = {
  text: 'c:annotation_label',
  pen: 'c:annotation_drawing',
  arrow: 'c:annotation_arrow',
  box: 'c:annotation_box',
} satisfies Record<AnnotationShape['type'], TKey>;

const toolKeys: Partial<Record<string, DrawTool>> = { t: 'text', p: 'pen', a: 'arrow', b: 'box' };

/** The tool Annotate opens on and the style of each tool's next shape: an editor opens as the last one was left. */
const remembered: { tool: DrawTool; label: LabelStyle; drawings: Record<DrawingTool, DrawingStyle> } = {
  tool: 'pen',
  label: { inverted: false, size: 'medium' },
  drawings: {
    pen: { color: 'red', size: 'medium' },
    arrow: { color: 'red', size: 'medium' },
    box: { color: 'red', size: 'medium' },
  },
};

export const lastDrawTool = () => remembered.tool;

const distanceToSegment = (point: Point, from: Point, to: Point) => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const lengthSquared = dx ** 2 + dy ** 2;
  const along = lengthSquared ? ((point.x - from.x) * dx + (point.y - from.y) * dy) / lengthSquared : 0;
  const share = Math.max(0, Math.min(1, along));
  return Math.hypot(point.x - (from.x + share * dx), point.y - (from.y + share * dy));
};

const isInside = (point: Point, rect: Rect, slop = 0) =>
  point.x >= rect.x - slop && point.x <= rect.x + rect.width + slop && point.y >= rect.y - slop && point.y <= rect.y + rect.height + slop;

const hitShape = (shapes: AnnotationShape[], point: Point, slop: number) => {
  for (let index = shapes.length - 1; index >= 0; index--) {
    const shape = shapes[index];
    if (shape.type === 'arrow') {
      if (distanceToSegment(point, shape, { x: shape.x + shape.width, y: shape.y + shape.height }) <= slop) return index;
      continue;
    }
    const area = normalize(shape);
    if (!isInside(point, area, slop)) continue;
    if (shape.type === 'pen') {
      const local = { x: point.x - shape.x, y: point.y - shape.y };
      const near = shape.points.some((from, at) => distanceToSegment(local, from, shape.points[at + 1] ?? from) <= slop);
      if (near) return index;
      continue;
    }
    // A box is an outline: its inside stays free for the shapes it frames
    const nearEdge =
      Math.abs(point.x - area.x) <= slop ||
      Math.abs(point.x - area.x - area.width) <= slop ||
      Math.abs(point.y - area.y) <= slop ||
      Math.abs(point.y - area.y - area.height) <= slop;
    if (shape.type !== 'box' || nearEdge) return index;
  }
  return null;
};

/** The largest rectangle of an aspect ratio in the middle of `bounds`. */
const fitAspect = (bounds: Rect, aspect: number): Rect => {
  const width = Math.min(bounds.width, bounds.height * aspect);
  const height = width / aspect;
  return { x: bounds.x + (bounds.width - width) / 2, y: bounds.y + (bounds.height - height) / 2, width, height };
};

/** `rect` with the side or corner of `handle` dragged to `to`: it never flips, and with `aspect` it keeps that ratio inside `bounds`. */
const resizeRect = (rect: Rect, handle: SideHandle, to: Point, bounds: Rect, minSize: number, aspect?: number): Rect => {
  if (aspect === undefined) {
    let [left, top, right, bottom] = [rect.x, rect.y, rect.x + rect.width, rect.y + rect.height];
    if (handle.x < 0) left = Math.min(to.x, right - minSize);
    if (handle.x > 0) right = Math.max(to.x, left + minSize);
    if (handle.y < 0) top = Math.min(to.y, bottom - minSize);
    if (handle.y > 0) bottom = Math.max(to.y, top + minSize);
    return { x: left, y: top, width: right - left, height: bottom - top };
  }
  const anchor = { x: handle.x < 0 ? rect.x + rect.width : rect.x, y: handle.y < 0 ? rect.y + rect.height : rect.y };
  const reachX = Math.max(minSize, (to.x - anchor.x) * handle.x);
  const reachY = Math.max(minSize / aspect, (to.y - anchor.y) * handle.y);
  const roomX = handle.x < 0 ? anchor.x - bounds.x : bounds.x + bounds.width - anchor.x;
  const roomY = handle.y < 0 ? anchor.y - bounds.y : bounds.y + bounds.height - anchor.y;
  const width = Math.min(Math.max(reachX, reachY * aspect), roomX, roomY * aspect);
  const height = width / aspect;
  return { x: handle.x < 0 ? anchor.x - width : anchor.x, y: handle.y < 0 ? anchor.y - height : anchor.y, width, height };
};

const handlePoint = (rect: Rect, handle: SideHandle): Point => ({
  x: rect.x + (rect.width * (handle.x + 1)) / 2,
  y: rect.y + (rect.height * (handle.y + 1)) / 2,
});

/** Where a selected shape is gripped to change its size: a box by its corners, an arrow by its ends. */
const shapeHandles = (shape: AnnotationShape): { handle: Handle; at: Point }[] => {
  if (shape.type === 'arrow') {
    return [
      { handle: 'start', at: shape },
      { handle: 'end', at: { x: shape.x + shape.width, y: shape.y + shape.height } },
    ];
  }
  if (shape.type !== 'box') return [];
  const area = normalize(shape);
  return corners.map((handle) => ({ handle, at: handlePoint(area, handle) }));
};

const isEditable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement);

const shapeName = (shape: AnnotationShape) => i18n.t(shapeNouns[shape.type]);

/** Mounts a canvas that fills `container`, for a crop, turns, labels, pen strokes, arrows and boxes over `image`. */
export const createAnnotator = (container: HTMLElement, image: Blob, options: AnnotatorOptions): Annotator => {
  const fontFamily = getComputedStyle(container).fontFamily || 'sans-serif';
  const aspect = options.cropAspectRatio;
  const cropHandles = aspect === undefined ? [...corners, ...sides] : corners;

  let state: Snapshot = {
    shapes: options.layer?.shapes ?? [],
    turns: options.layer?.turns ?? 0,
    ...(options.layer?.crop ? { crop: options.layer.crop } : {}),
  };
  let opened = JSON.stringify(state);
  const undoStack: { state: Snapshot; what: TKey }[] = [];
  let tool = options.tool;
  let selected: number | null = null;
  let drag: Drag | null = null;
  /** The pointer that holds the drag: another finger on the page neither moves nor ends it. */
  let dragPointer: number | null = null;
  /** The first of two presses that draw a shape. */
  let anchor: Point | null = null;
  let hover: Point | null = null;
  let label: Label | null = null;
  /** The target whose arrow key moves fold into one step to undo. */
  let nudged: string | null = null;
  let bitmap: ImageBitmap | null = null;
  let picture: TurnedPicture | null = null;
  /** Screen pixels per picture pixel, and the screen position of the shown part's top left corner. */
  let scale = 1;
  let origin: Point = { x: 0, y: 0 };
  let fit = 1;
  let zoom = 1;
  let pan: Point = { x: 0, y: 0 };
  let shownKey = '';
  let frame = 0;
  let destroyed = false;
  let pendingSave: Promise<unknown> = Promise.resolve();
  const pointers = new Map<number, Point>();
  /** The spread and middle of two fingers; it stays until every finger is up, which keeps a lifted pinch from drawing. */
  let pinch: { spread: number; middle: Point } | null = null;

  const stage = document.createElement('div');
  stage.className = 'relative size-full min-h-0 overflow-hidden';
  // A shadow and a hairline around the shown picture, under the canvas: a white picture keeps its edge on a white dialog
  const pictureEdge = document.createElement('div');
  pictureEdge.className = 'ring-foreground/10 pointer-events-none absolute shadow-lg ring-1';
  const canvas = document.createElement('canvas');
  // touch-none: one finger draws and two zoom the picture, never the page. A phone dims the picture while a label is typed
  canvas.className =
    'peer absolute inset-0 size-full touch-none transition-opacity duration-150 focus-visible:outline-hidden pointer-coarse:in-data-typing:opacity-45';
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'application');
  canvas.setAttribute('aria-label', i18n.t('c:annotation_picture'));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D is unavailable');
  // The canvas's focus ring, drawn around the shown picture: the app's focus ring, which a narrow touch screen leaves out
  const focusRing = document.createElement('div');
  focusRing.className =
    'pointer-events-none absolute hidden rounded-xs ring-2 ring-ring ring-offset-2 ring-offset-background focus-ring:peer-focus-visible:block';
  const selectionSlot = document.createElement('div');
  selectionSlot.className = 'absolute size-0';
  selectionSlot.hidden = true;
  stage.append(pictureEdge, canvas, focusRing, selectionSlot);
  container.append(stage);
  prepareAnnouncement(container);

  // Keys work while focus is anywhere in the annotator's dialog, its Discard and Save changes included
  const scope = container.closest('[role="dialog"]') ?? container;
  const say = (message: string) => announce(container, message);

  const full = (): Rect => ({ x: 0, y: 0, width: picture?.width ?? 0, height: picture?.height ?? 0 });
  /** The part of the picture on screen: all of it under the crop tool, else what the crop keeps. */
  const shown = () => (tool === 'crop' ? full() : (state.crop ?? full()));
  const cropFrame = () => state.crop ?? full();
  /** The longer side of the picture as it shows: what a new shape sizes from. */
  const unit = () => {
    const kept = state.crop ?? full();
    return Math.max(kept.width, kept.height);
  };
  const selectedShape = () => (selected === null ? undefined : state.shapes.at(selected));
  const styleFor = (kind: DrawingTool) => ({ ...remembered.drawings[kind], unit: unit() });

  /** What the style buttons change: the label being typed, else the selected shape, else the next shape of the tool. */
  const styleTarget = (): { type: 'label'; style: LabelStyle } | { type: 'drawing'; style: DrawingStyle } => {
    if (label) return { type: 'label', style: label.style };
    const shape = selectedShape();
    if (shape) return shape.type === 'text' ? { type: 'label', style: shape } : { type: 'drawing', style: shape };
    const next = tool === 'crop' ? remembered.tool : tool;
    return next === 'text' ? { type: 'label', style: remembered.label } : { type: 'drawing', style: remembered.drawings[next] };
  };

  let shownState = '';

  // Every pointer move refreshes: a toolbar only hears a change
  const syncState = () => {
    const shape = selectedShape();
    const target = styleTarget();
    const next: AnnotatorState = {
      tool,
      styleType: target.type,
      color: target.type === 'drawing' ? target.style.color : 'red',
      inverted: target.type === 'label' && target.style.inverted,
      size: target.style.size,
      canUndo: undoStack.length > 0,
      selected: !!shape,
      typing: !!label,
    };
    const serialized = JSON.stringify(next);
    if (serialized !== shownState) {
      shownState = serialized;
      options.onChange(next);
    }
    canvas.style.cursor = tool === 'text' ? 'text' : 'crosshair';
    stage.toggleAttribute('data-typing', !!label);
  };

  const toScreen = (point: Point): Point => {
    const part = shown();
    return { x: origin.x + (point.x - part.x) * scale, y: origin.y + (point.y - part.y) * scale };
  };

  const shapeBetween = (kind: 'box' | 'arrow', start: Point, end: Point): AnnotationShape => {
    const rect = { x: start.x, y: start.y, width: end.x - start.x, height: end.y - start.y };
    if (kind === 'arrow') return { type: 'arrow', ...rounded(rect), ...styleFor('arrow') };
    return { type: 'box', ...rounded(normalize(rect)), ...styleFor('box') };
  };

  const penShape = (points: Point[]): AnnotationShape => {
    const x = Math.min(...points.map((point) => point.x));
    const y = Math.min(...points.map((point) => point.y));
    return {
      type: 'pen',
      x,
      y,
      width: Math.max(...points.map((point) => point.x)) - x,
      height: Math.max(...points.map((point) => point.y)) - y,
      points: points.map((point) => ({ x: point.x - x, y: point.y - y })),
      ...styleFor('pen'),
    };
  };

  /** A crop dragged from `start` to `end`, at the aspect ratio when one holds. */
  const cropBetween = (start: Point, end: Point): Rect => {
    if (aspect === undefined) return normalize({ x: start.x, y: start.y, width: end.x - start.x, height: end.y - start.y });
    const handle: SideHandle = { x: end.x < start.x ? -1 : 1, y: end.y < start.y ? -1 : 1 };
    return resizeRect({ ...start, width: 0, height: 0 }, handle, end, full(), 1, aspect);
  };

  const shownShapes = () => {
    const editing = label?.index;
    const shapes = editing === null || editing === undefined ? state.shapes : state.shapes.filter((_, at) => at !== editing);
    if (drag?.type === 'pen') return [...shapes, penShape(drag.points)];
    if (drag?.type === 'draw' && drag.tool !== 'crop') return [...shapes, shapeBetween(drag.tool, drag.start, drag.end)];
    if (!drag && anchor && hover && tool !== 'crop' && tool !== 'text' && tool !== 'pen') return [...shapes, shapeBetween(tool, anchor, hover)];
    return shapes;
  };

  const paintHandle = (at: Point) => {
    context.beginPath();
    context.arc(at.x, at.y, handleRadiusPx / scale, 0, Math.PI * 2);
    context.fillStyle = marks.light;
    context.fill();
    context.lineWidth = 1.5 / scale;
    context.strokeStyle = marks.dark;
    context.stroke();
  };

  const paintSelection = (shape: AnnotationShape) => {
    if (shape.type !== 'arrow') {
      const pad = (shape.type === 'text' || shape.type === 'pen' ? 4 : 0) / scale;
      const area = normalize(shape);
      const outline = () => context.strokeRect(area.x - pad, area.y - pad, area.width + pad * 2, area.height + pad * 2);
      context.save();
      context.lineWidth = 1.5 / scale;
      context.setLineDash([4 / scale, 4 / scale]);
      context.strokeStyle = marks.light;
      outline();
      context.lineDashOffset = 4 / scale;
      context.strokeStyle = marks.dark;
      outline();
      context.restore();
    }
    for (const { at } of shapeHandles(shape)) paintHandle(at);
  };

  const paintCropFrame = (rect: Rect) => {
    const whole = full();
    context.save();
    context.fillStyle = 'rgb(0 0 0 / 0.55)';
    context.beginPath();
    context.rect(whole.x, whole.y, whole.width, whole.height);
    context.rect(rect.x, rect.y, rect.width, rect.height);
    context.fill('evenodd');
    context.lineWidth = 3 / scale;
    context.strokeStyle = marks.shade;
    context.strokeRect(rect.x, rect.y, rect.width, rect.height);
    context.lineWidth = 1.5 / scale;
    context.strokeStyle = marks.light;
    context.strokeRect(rect.x, rect.y, rect.width, rect.height);
    // A bracket on each corner and a bar on each side that drags, just outside the frame: on the dimmed part, never on the crop
    const arm = Math.min(bracketPx / scale, rect.width / 3, rect.height / 3);
    const out = 2 / scale;
    const grips = new Path2D();
    for (const handle of cropHandles) {
      const edge = handlePoint(rect, handle);
      const at = { x: edge.x + handle.x * out, y: edge.y + handle.y * out };
      if (handle.x && handle.y) {
        grips.moveTo(at.x, at.y - handle.y * arm);
        grips.lineTo(at.x, at.y);
        grips.lineTo(at.x - handle.x * arm, at.y);
      } else {
        grips.moveTo(at.x - (handle.y * arm) / 2, at.y - (handle.x * arm) / 2);
        grips.lineTo(at.x + (handle.y * arm) / 2, at.y + (handle.x * arm) / 2);
      }
    }
    context.lineCap = 'square';
    context.lineWidth = 7 / scale;
    context.strokeStyle = marks.shade;
    context.stroke(grips);
    context.lineWidth = 4 / scale;
    context.strokeStyle = marks.light;
    context.stroke(grips);
    context.restore();
  };

  const placeSelectionSlot = () => {
    const shape = selectedShape();
    selectionSlot.hidden = !shape || !!drag || !!label || tool === 'crop';
    if (!shape || selectionSlot.hidden) return;
    const area = normalize(shape);
    const corner = toScreen({ x: area.x + area.width, y: area.y });
    selectionSlot.style.left = `${Math.max(0, Math.min(stage.clientWidth, corner.x))}px`;
    selectionSlot.style.top = `${Math.max(0, Math.min(stage.clientHeight, corner.y))}px`;
  };

  /** Puts the focus ring around the shown picture, 4 px inside the stage, which clips the ring and its offset. */
  /** The edge on the shown picture, and the focus ring kept inside the stage where the picture is zoomed past it. */
  const placeFrames = () => {
    const part = shown();
    Object.assign(pictureEdge.style, {
      left: `${origin.x}px`,
      top: `${origin.y}px`,
      width: `${part.width * scale}px`,
      height: `${part.height * scale}px`,
    });
    const left = Math.max(4, origin.x);
    const top = Math.max(4, origin.y);
    const right = Math.min(stage.clientWidth - 4, origin.x + part.width * scale);
    const bottom = Math.min(stage.clientHeight - 4, origin.y + part.height * scale);
    Object.assign(focusRing.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
  };

  const placeLabel = () => {
    if (!label) return;
    const { input, at, style } = label;
    const { fontSize, height, padding } = labelMetrics(style, fontFamily);
    const colors = labelColorsOf(style.inverted);
    // Typed at a size that reads, where the picture shows small: the label takes its own size once kept
    const typedScale = Math.max(scale, minTypedFontPx / fontSize);
    const width = Math.max(labelSize(input.value || ' ', style, fontFamily).width, height * 1.5) * typedScale + 2;
    const middle = toScreen(at);
    Object.assign(input.style, {
      left: `${Math.max(0, Math.min(middle.x, stage.clientWidth - width))}px`,
      top: `${middle.y - (height * typedScale) / 2}px`,
      width: `${width}px`,
      height: `${height * typedScale}px`,
      padding: `0 ${padding * typedScale}px`,
      font: `600 ${fontSize * typedScale}px ${fontFamily}`,
      backgroundColor: colors.fill,
      color: colors.text,
    });
  };

  const draw = () => {
    frame = 0;
    if (!bitmap || destroyed) return;
    if (picture?.turns !== state.turns) picture = turnPicture(bitmap, state.turns);
    const part = shown();
    const pixelRatio = canvas.width / Math.max(1, stage.clientWidth);
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    const k = scale * pixelRatio;
    context.setTransform(k, 0, 0, k, (origin.x - part.x * scale) * pixelRatio, (origin.y - part.y * scale) * pixelRatio);
    context.save();
    context.beginPath();
    context.rect(part.x, part.y, part.width, part.height);
    context.clip();
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(picture.image, 0, 0);
    paintShapes(context, shownShapes(), fontFamily);
    context.restore();
    if (tool === 'crop') {
      if (drag?.type === 'draw') paintCropFrame(cropBetween(drag.start, drag.end));
      else paintCropFrame(anchor && hover ? cropBetween(anchor, hover) : cropFrame());
    } else {
      const shape = selectedShape();
      if (shape && !label) paintSelection(shape);
    }
    if (anchor && !drag) paintHandle(anchor);
    placeSelectionSlot();
    placeFrames();
  };

  /** Sets the picture's place for the zoom and pan, which it first holds inside what the stage can show. */
  const place = () => {
    const part = shown();
    const room = { width: stage.clientWidth - stagePaddingPx * 2, height: stage.clientHeight - stagePaddingPx * 2 };
    scale = fit * zoom;
    const size = { width: part.width * scale, height: part.height * scale };
    const slack = { x: Math.max(0, (size.width - room.width) / 2), y: Math.max(0, (size.height - room.height) / 2) };
    pan = { x: Math.max(-slack.x, Math.min(slack.x, pan.x)), y: Math.max(-slack.y, Math.min(slack.y, pan.y)) };
    origin = { x: (stage.clientWidth - size.width) / 2 + pan.x, y: (stage.clientHeight - size.height) / 2 + pan.y };
    placeLabel();
    if (frame) cancelAnimationFrame(frame);
    draw();
  };

  const layout = () => {
    if (!bitmap || destroyed) return;
    if (picture?.turns !== state.turns) picture = turnPicture(bitmap, state.turns);
    const width = stage.clientWidth - stagePaddingPx * 2;
    const height = stage.clientHeight - stagePaddingPx * 2;
    if (width <= 0 || height <= 0) return;
    const part = shown();
    fit = Math.min(width / part.width, height / part.height, maxFit);
    const pixelRatio = window.devicePixelRatio || 1;
    canvas.width = Math.round(stage.clientWidth * pixelRatio);
    canvas.height = Math.round(stage.clientHeight * pixelRatio);
    place();
  };

  const refresh = () => {
    syncState();
    if (destroyed || !bitmap) return;
    // Another part of the picture shows after a turn: it is fitted anew
    const key = `${state.turns}:${JSON.stringify(shown())}`;
    if (key !== shownKey) {
      shownKey = key;
      zoom = 1;
      pan = { x: 0, y: 0 };
      return layout();
    }
    if (!frame) frame = requestAnimationFrame(draw);
  };

  /** Stores `next` as one step to undo; false for one that changes nothing, which stores none. */
  const commit = (next: Snapshot, what: TKey, message: string) => {
    if (JSON.stringify(next) === JSON.stringify(state)) return false;
    undoStack.push({ state, what });
    state = next;
    nudged = null;
    say(message);
    refresh();
    return true;
  };

  const withShape = (index: number, shape: AnnotationShape): Snapshot => ({
    ...state,
    shapes: state.shapes.map((old, at) => (at === index ? shape : old)),
  });
  const withCrop = (crop: Rect | undefined): Snapshot => ({ shapes: state.shapes, turns: state.turns, ...(crop ? { crop } : {}) });

  const addShape = (shape: AnnotationShape) => {
    if (state.shapes.length >= annotationLimits.shapeCount) return;
    commit({ ...state, shapes: [...state.shapes, shape] }, shapeNouns[shape.type], i18n.t('c:annotation_added', { shape: shapeName(shape) }));
    selected = state.shapes.length - 1;
    refresh();
  };

  const changeShape = (index: number, shape: AnnotationShape) =>
    commit(withShape(index, shape), shapeNouns[shape.type], i18n.t('c:annotation_changed', { shape: shapeName(shape) }));

  /** The state with `crop` in place, where a crop that keeps the whole picture is none. */
  const croppedState = (crop: Rect | undefined) => {
    const whole = full();
    const kept = crop && rounded(crop);
    return withCrop(kept && (kept.width < whole.width || kept.height < whole.height) ? kept : undefined);
  };
  const cropMessage = (next: Snapshot) => i18n.t(next.crop ? 'c:annotation_cropped' : 'c:annotation_crop_removed');

  const setCrop = (crop: Rect | undefined) => {
    const next = croppedState(crop);
    commit(next, 'c:crop', cropMessage(next));
  };

  /** The picture point under a pointer, held inside the shown part, and how far outside that part it fell, in screen pixels. */
  const toPicturePoint = (client: Point) => {
    const box = stage.getBoundingClientRect();
    const part = shown();
    const raw = { x: part.x + (client.x - box.left - origin.x) / scale, y: part.y + (client.y - box.top - origin.y) / scale };
    const point = { x: Math.max(part.x, Math.min(part.x + part.width, raw.x)), y: Math.max(part.y, Math.min(part.y + part.height, raw.y)) };
    return { point, outsidePx: Math.hypot(raw.x - point.x, raw.y - point.y) * scale };
  };

  const closeLabel = (keep: boolean, refocus: boolean) => {
    if (!label) return;
    const { input, at, style, index } = label;
    label = null;
    input.remove();
    const text = input.value.trim().slice(0, annotationLimits.textLength);
    const edited = index === null ? undefined : state.shapes[index];
    if (keep && text) {
      const size = labelSize(text, style, fontFamily);
      const shape = keepInside<AnnotationShape>(
        { type: 'text', ...rounded({ x: at.x, y: at.y - size.height / 2, ...size }), text, ...style },
        shown(),
      );
      if (index === null) addShape(shape);
      else if (edited?.type === 'text' && (edited.text !== text || edited.inverted !== style.inverted || edited.size !== style.size)) {
        changeShape(index, shape);
      }
    } else if (keep && index !== null && edited) {
      // A label whose words were all removed goes
      selected = index;
      removeSelection();
    }
    if (refocus) canvas.focus({ preventScroll: true });
    refresh();
  };

  /** Opens the input a label's words are typed in: at `at` for a new label, over the shape at `index` to change its words. */
  const openLabel = (at: Point, index: number | null = null) => {
    const edited = index === null ? undefined : state.shapes[index];
    if (index === null && state.shapes.length >= annotationLimits.shapeCount) return;
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = annotationLimits.textLength;
    input.className = 'absolute rounded-full shadow-[0_2px_8px_rgb(0_0_0/0.35)] outline-none';
    input.setAttribute('aria-label', i18n.t('c:annotation_label_text'));
    if (edited?.type === 'text') input.value = edited.text;
    input.addEventListener('input', placeLabel);
    input.addEventListener('blur', () => closeLabel(true, false));
    stage.append(input);
    const style =
      edited?.type === 'text' ? { inverted: edited.inverted, size: edited.size, unit: edited.unit } : { ...remembered.label, unit: unit() };
    label = { input, at, style, index };
    placeLabel();
    input.focus({ preventScroll: true });
    refresh();
  };

  const cancelDrag = () => {
    if ((drag?.type === 'move' || drag?.type === 'resize') && drag.moved) state = drag.before;
    drag = null;
    refresh();
  };

  /** The spread and the middle of the first two pointers down. */
  const fingers = () => {
    const [a, b] = [...pointers.values()];
    return { spread: Math.hypot(b.x - a.x, b.y - a.y), middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };

  const startPinch = () => {
    cancelDrag();
    anchor = null;
    pinch = fingers();
  };

  /** Zooms by `factor` and moves the picture point that was under `from` to `to`, both on screen. */
  const zoomAt = (to: Point, factor: number, from = to) => {
    const box = stage.getBoundingClientRect();
    const part = shown();
    const held = { x: part.x + (from.x - box.left - origin.x) / scale, y: part.y + (from.y - box.top - origin.y) / scale };
    zoom = Math.max(1, Math.min(maxZoom, zoom * factor));
    const next = fit * zoom;
    pan = {
      x: to.x - box.left - (stage.clientWidth - part.width * next) / 2 - (held.x - part.x) * next,
      y: to.y - box.top - (stage.clientHeight - part.height * next) / 2 - (held.y - part.y) * next,
    };
    place();
  };

  const movePinch = (last: NonNullable<typeof pinch>) => {
    if (pointers.size < 2) return;
    pinch = fingers();
    zoomAt(pinch.middle, last.spread ? pinch.spread / last.spread : 1, last.middle);
  };

  const moveTarget = (current: Extract<Drag, { type: 'move' }>, point: Point) => {
    const moved = { x: current.origin.x + point.x - current.start.x, y: current.origin.y + point.y - current.start.y };
    if (current.target === 'crop') {
      state = withCrop(keepInside(rounded({ ...cropFrame(), ...moved }), full()));
      return;
    }
    state = withShape(current.target, { ...state.shapes[current.target], x: Math.round(moved.x), y: Math.round(moved.y) });
  };

  const resizeTarget = ({ handle, target, before }: Extract<Drag, { type: 'resize' }>, point: Point) => {
    if (target === 'crop') {
      if (typeof handle === 'string') return;
      const whole = full();
      const minSize = Math.min(minCropPx / scale, whole.width, whole.height);
      state = withCrop(rounded(resizeRect(before.crop ?? whole, handle, point, whole, minSize, aspect)));
      return;
    }
    const shape = before.shapes[target];
    const end = { x: shape.x + shape.width, y: shape.y + shape.height };
    if (handle === 'start') state = withShape(target, { ...shape, ...rounded({ ...point, width: end.x - point.x, height: end.y - point.y }) });
    else if (handle === 'end')
      state = withShape(target, { ...shape, ...rounded({ x: shape.x, y: shape.y, width: point.x - shape.x, height: point.y - shape.y }) });
    else state = withShape(target, { ...shape, ...rounded(resizeRect(normalize(shape), handle, point, shown(), minDragPx / scale)) });
  };

  const onPointerMove = (event: PointerEvent) => {
    if (pointers.has(event.pointerId)) pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch) return movePinch(pinch);
    // The shape two presses draw follows a mouse between them
    const follows = !drag && !!anchor && event.pointerType === 'mouse';
    if (drag ? event.pointerId !== dragPointer : !follows) return;
    const { point } = toPicturePoint({ x: event.clientX, y: event.clientY });
    if (!drag) {
      hover = point;
      return refresh();
    }
    if (drag.type === 'draw') drag.end = point;
    else if (drag.type === 'pen') {
      const last = drag.points.at(-1);
      if (!last || Math.hypot(point.x - last.x, point.y - last.y) * scale >= penStepPx) drag.points.push(point);
    } else if (drag.type === 'move') {
      if (!drag.moved && Math.hypot(point.x - drag.start.x, point.y - drag.start.y) * scale < minDragPx) return;
      drag.moved = true;
      moveTarget(drag, point);
    } else if (drag.type === 'resize') {
      drag.moved = true;
      resizeTarget(drag, point);
    }
    refresh();
  };

  const endDraw = (ended: Extract<Drag, { type: 'draw' }>) => {
    const isPress = Math.hypot(ended.end.x - ended.start.x, ended.end.y - ended.start.y) * scale < minDragPx;
    // A press without a drag is the first or the second of two presses that span the shape
    const start = isPress ? anchor : ended.start;
    if (isPress && !anchor) {
      anchor = ended.start;
      hover = null;
      return;
    }
    anchor = null;
    if (!start || Math.hypot(ended.end.x - start.x, ended.end.y - start.y) * scale < minDragPx) return;
    if (ended.tool !== 'crop') return addShape(shapeBetween(ended.tool, start, ended.end));
    const crop = cropBetween(start, ended.end);
    // A frame too small to grip again is a slip of the finger
    if (Math.min(crop.width, crop.height) * scale >= minCropPx) setCrop(crop);
  };

  const endMove = (ended: Extract<Drag, { type: 'move' | 'resize' }>) => {
    if (ended.moved) {
      const shape = ended.target === 'crop' ? null : state.shapes[ended.target];
      const moved = state;
      state = ended.before;
      if (shape) commit(moved, shapeNouns[shape.type], i18n.t('c:annotation_changed', { shape: shapeName(shape) }));
      else commit(moved, 'c:crop', i18n.t('c:annotation_cropped'));
      return;
    }
    if (ended.type !== 'move' || ended.target === 'crop' || !ended.wasSelected) return;
    // A second press on a selected label opens its words
    const shape = state.shapes[ended.target];
    if (shape.type === 'text') openLabel({ x: shape.x, y: shape.y + shape.height / 2 }, ended.target);
  };

  const onPointerUp = (event: PointerEvent) => {
    pointers.delete(event.pointerId);
    if (pinch) {
      if (!pointers.size) pinch = null;
      return;
    }
    const ended = drag;
    if (!ended || event.pointerId !== dragPointer) return;
    drag = null;
    if (ended.type === 'place') openLabel(ended.start);
    else if (ended.type === 'pen') {
      if (ended.points.length > 1) addShape(penShape(ended.points));
    } else if (ended.type === 'draw') {
      ended.end = toPicturePoint({ x: event.clientX, y: event.clientY }).point;
      endDraw(ended);
    } else endMove(ended);
    refresh();
  };

  const onPointerCancel = (event: PointerEvent) => {
    pointers.delete(event.pointerId);
    if (pinch && !pointers.size) pinch = null;
    if (event.pointerId === dragPointer) cancelDrag();
  };

  /** What a press on the crop grips: a handle, the frame itself, or else a new frame. */
  const cropDragAt = (point: Point, slop: number): Drag => {
    const frameRect = cropFrame();
    const handle = cropHandles.find((candidate) => {
      const at = handlePoint(frameRect, candidate);
      return Math.hypot(point.x - at.x, point.y - at.y) <= slop;
    });
    if (!handle && !(state.crop && isInside(point, frameRect))) return { type: 'draw', tool: 'crop', start: point, end: point };
    anchor = null;
    if (handle) return { type: 'resize', target: 'crop', handle, before: state, moved: false };
    return { type: 'move', target: 'crop', start: point, origin: { x: frameRect.x, y: frameRect.y }, before: state, moved: false, wasSelected: true };
  };

  const saySelected = (shape: AnnotationShape) =>
    say(
      shape.type === 'text'
        ? i18n.t('c:annotation_label_selected', { text: shape.text })
        : i18n.t('c:annotation_selected', { shape: shapeName(shape) }),
    );

  /** What a press on a shape grips: a handle of the selected shape, or else the shape under the press, which it selects. */
  const shapeDragAt = (point: Point, slop: number): Drag | null => {
    const shape = selectedShape();
    const grip = shape && shapeHandles(shape).find(({ at }) => Math.hypot(point.x - at.x, point.y - at.y) <= slop);
    if (grip && selected !== null) return { type: 'resize', target: selected, handle: grip.handle, before: state, moved: false };
    // The pen draws over a shape: any other tool grips it
    const hit = tool === 'pen' ? null : hitShape(state.shapes, point, slop);
    if (hit === null) return null;
    const wasSelected = selected === hit;
    const { x, y } = state.shapes[hit];
    selected = hit;
    anchor = null;
    if (!wasSelected) saySelected(state.shapes[hit]);
    return { type: 'move', target: hit, start: point, origin: { x, y }, before: state, moved: false, wasSelected };
  };

  const onPointerDown = (event: PointerEvent) => {
    // The label's input and the selected shape's Delete take their own presses
    if (!picture || event.target !== canvas || (event.pointerType === 'mouse' && event.button !== 0)) return;
    // A context menu or another window can take a pointer's lift: a first pointer down starts clean
    if (event.isPrimary) {
      pointers.clear();
      pinch = null;
      if (drag) cancelDrag();
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) return startPinch();
    if (pointers.size > 2 || pinch || drag) return;
    if (label) return closeLabel(true, true);
    event.preventDefault();
    dragPointer = event.pointerId;
    canvas.focus({ preventScroll: true });
    const slop = (event.pointerType === 'mouse' ? 8 : 16) / scale;
    const { point, outsidePx } = toPicturePoint({ x: event.clientX, y: event.clientY });
    if (tool === 'crop') drag = outsidePx > slop * scale ? null : cropDragAt(point, slop);
    else {
      drag = shapeDragAt(point, slop);
      if (!drag) {
        selected = null;
        // A press beside the picture only lets go of the selection
        if (outsidePx > slop * scale) anchor = null;
        else if (tool === 'text') drag = { type: 'place', start: point };
        else if (tool === 'pen') drag = { type: 'pen', points: [point] };
        else drag = { type: 'draw', tool, start: point, end: point };
      }
    }
    refresh();
  };

  const onWheel = (event: WheelEvent) => {
    if (!picture) return;
    event.preventDefault();
    // A pinch on a trackpad arrives as a wheel with the control key
    if (event.ctrlKey) return zoomAt({ x: event.clientX, y: event.clientY }, Math.exp(-event.deltaY * wheelZoomSensitivity));
    pan = { x: pan.x - event.deltaX, y: pan.y - event.deltaY };
    place();
  };

  const setTool = (next: DrawTool) => {
    closeLabel(true, false);
    tool = next;
    remembered.tool = next;
    anchor = null;
    refresh();
  };

  // A label takes `inverted` and size, a drawing color and size: what the other takes passes it by
  const restyle = ({ color, inverted, size }: Partial<LabelStyle & DrawingStyle>) => {
    const labelChange: Partial<LabelStyle> = { ...(inverted !== undefined && { inverted }), ...(size && { size }) };
    const drawingChange: Partial<DrawingStyle> = { ...(color && { color }), ...(size && { size }) };
    if (label) {
      Object.assign(label.style, labelChange);
      Object.assign(remembered.label, labelChange);
      placeLabel();
      return syncState();
    }
    const shape = selectedShape();
    if (selected !== null && shape) {
      if (shape.type !== 'text') {
        Object.assign(remembered.drawings[shape.type], drawingChange);
        return changeShape(selected, { ...shape, ...drawingChange });
      }
      Object.assign(remembered.label, labelChange);
      const next = { ...shape, ...labelChange };
      // A label keeps its left end and its middle line when its size changes
      const size = labelSize(next.text, next, fontFamily);
      return changeShape(selected, keepInside({ ...next, y: Math.round(next.y + (next.height - size.height) / 2), ...size }, shown()));
    }
    if (tool === 'text') Object.assign(remembered.label, labelChange);
    else if (tool !== 'crop') Object.assign(remembered.drawings[tool], drawingChange);
    syncState();
  };

  const turn = () => {
    if (!picture || aspect !== undefined) return;
    closeLabel(true, false);
    const { width, height } = picture;
    const turned = { x: 0, y: 0, width: height, height: width };
    const shapes = state.shapes.map((shape) => {
      const next = turnShape(shape, height);
      return next.type === 'text' ? keepInside(next, turned) : next;
    });
    selected = null;
    commit(
      { shapes, turns: nextTurn[state.turns], ...(state.crop ? { crop: turnRect(state.crop, height) } : {}) },
      'c:rotation',
      i18n.t('c:annotation_turned'),
    );
  };

  const undo = () => {
    closeLabel(true, false);
    const entry = undoStack.pop();
    if (!entry) return;
    state = entry.state;
    selected = null;
    anchor = null;
    nudged = null;
    say(i18n.t('c:annotation_undone', { shape: i18n.t(entry.what) }));
    refresh();
  };

  function removeSelection() {
    const shape = selectedShape();
    if (selected === null || !shape) return false;
    const index = selected;
    selected = null;
    commit(
      { ...state, shapes: state.shapes.filter((_, at) => at !== index) },
      shapeNouns[shape.type],
      i18n.t('c:annotation_removed', { shape: shapeName(shape) }),
    );
    canvas.focus({ preventScroll: true });
    return true;
  }

  /** Selects the next shape in the order drawn, or the one before; false at either end, where the focus moves on. */
  const selectNext = (backwards: boolean) => {
    if (tool === 'crop') return false;
    const next = selected === null ? (backwards ? state.shapes.length - 1 : 0) : selected + (backwards ? -1 : 1);
    const shape = next < 0 ? undefined : state.shapes.at(next);
    selected = shape ? next : null;
    if (shape) saySelected(shape);
    refresh();
    return !!shape;
  };

  /** A crop after one arrow key press: moved, or with Alt sized from its bottom right corner. */
  const nudgedCrop = (dx: number, dy: number, resizes: boolean) => {
    const frameRect = cropFrame();
    const bounds = full();
    if (!resizes) return keepInside({ ...frameRect, x: frameRect.x + dx, y: frameRect.y + dy }, bounds);
    // A frame that holds an aspect ratio sizes both ways with either key
    const width = frameRect.width + (aspect === undefined ? dx : dx || dy * aspect);
    const height = aspect === undefined ? frameRect.height + dy : width / aspect;
    const to = { x: Math.min(frameRect.x + width, bounds.width), y: Math.min(frameRect.y + height, bounds.height) };
    return resizeRect(frameRect, { x: 1, y: 1 }, to, bounds, 1, aspect);
  };

  /** A shape after one arrow key press: moved, or with Alt sized where its kind takes a size of its own. */
  const nudgedShape = (shape: AnnotationShape, dx: number, dy: number, resizes: boolean): AnnotationShape => {
    if (!resizes) return { ...shape, x: shape.x + dx, y: shape.y + dy };
    if (shape.type === 'arrow') return { ...shape, width: shape.width + dx, height: shape.height + dy };
    if (shape.type !== 'box') return shape;
    return { ...shape, width: Math.max(1, shape.width + dx), height: Math.max(1, shape.height + dy) };
  };

  /** Arrow key presses in a row on one target, identified by `key`, undo as one step. */
  const nudgeTo = (next: Snapshot, key: string, what: TKey, message: string) => {
    if (nudged === key) state = next;
    else if (commit(next, what, message)) nudged = key;
  };

  /** One arrow key press on the selected shape, or on the crop under its tool: by a whole picture pixel at least. */
  const nudge = (dx: number, dy: number, resizes: boolean) => {
    const shape = selectedShape();
    const by = { x: Math.round(dx) || Math.sign(dx), y: Math.round(dy) || Math.sign(dy) };
    if (selected === null || !shape) {
      if (tool !== 'crop') return false;
      const next = croppedState(nudgedCrop(by.x, by.y, resizes));
      nudgeTo(next, `crop:${resizes}`, 'c:crop', cropMessage(next));
    } else {
      const next = withShape(selected, nudgedShape(shape, by.x, by.y, resizes));
      nudgeTo(next, `${selected}:${resizes}`, shapeNouns[shape.type], i18n.t('c:annotation_changed', { shape: shapeName(shape) }));
    }
    refresh();
    return true;
  };

  /** Enter on the picture: opens the selected label's words, or else adds the tool's shape in the middle of what shows. */
  const addAtMiddle = () => {
    const shape = selectedShape();
    if (selected !== null && shape?.type === 'text') return openLabel({ x: shape.x, y: shape.y + shape.height / 2 }, selected);
    const part = shown();
    const middle = { x: part.x + part.width / 2, y: part.y + part.height / 2 };
    const reach = { x: part.width / 10, y: part.height / 10 };
    if (tool === 'text') openLabel({ x: middle.x - reach.x, y: middle.y });
    else if (tool === 'arrow')
      addShape(shapeBetween('arrow', { x: middle.x - reach.x, y: middle.y + reach.y }, { x: middle.x + reach.x, y: middle.y - reach.y }));
    else if (tool === 'box')
      addShape(shapeBetween(tool, { x: middle.x - reach.x, y: middle.y - reach.y }, { x: middle.x + reach.x, y: middle.y + reach.y }));
  };

  const arrowSteps: Partial<Record<string, [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

  /** Keys of the picture itself, while it has the focus. */
  const onPictureKey = (event: KeyboardEvent) => {
    if (event.key === 'Tab') return selectNext(event.shiftKey);
    if (event.key === 'Enter') {
      addAtMiddle();
      return true;
    }
    const direction = arrowSteps[event.key];
    if (direction) {
      const distance = (event.shiftKey ? 10 : 1) / scale;
      return nudge(direction[0] * distance, direction[1] * distance, event.altKey);
    }
    // The crop tool stays for as long as the annotator does
    const picked = tool === 'crop' || event.altKey ? undefined : toolKeys[event.key.toLowerCase()];
    if (picked) setTool(picked);
    return !!picked;
  };

  /** Escape ends one thing at a time: the label being typed, a drag, a first press, then the selection. */
  const endOnEscape = () => {
    if (drag) cancelDrag();
    else if (anchor) anchor = null;
    else if (selected !== null) selected = null;
    else return false;
    refresh();
    return true;
  };

  // Capture phase on window: an Escape the annotator uses must not reach the dialog's own Escape handler
  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target;
    if (!(target instanceof Node) || !(scope.contains(target) || target === document.body)) return;
    const used = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (label && target === label.input) {
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      used();
      return closeLabel(event.key === 'Enter', true);
    }
    if (isEditable(target)) return;
    // A step back or a removal under a drag would leave it holding another shape
    if (drag && event.key !== 'Escape') return;
    const withModifier = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (withModifier && key === 'z' && !event.shiftKey) {
      used();
      return undo();
    }
    if (withModifier) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (removeSelection()) used();
      return;
    }
    if (event.key === 'Escape') {
      if (endOnEscape()) return used();
      if (!options.onEscape) return;
      used();
      return options.onEscape(isDirty());
    }
    if (target === canvas && onPictureKey(event)) used();
  };

  stage.addEventListener('pointerdown', onPointerDown);
  stage.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  window.addEventListener('keydown', onKeyDown, true);
  const observer = new ResizeObserver(() => layout());
  observer.observe(stage);
  syncState();

  const loaded = decodePicture(image);
  loaded.then(
    (decoded) => {
      if (destroyed) return decoded.close();
      bitmap = decoded;
      picture = turnPicture(decoded, state.turns);
      // A picture that must hold an aspect ratio opens with the largest crop of it
      if (aspect !== undefined && !state.crop) {
        state = withCrop(rounded(fitAspect(full(), aspect)));
        opened = JSON.stringify(state);
      }
      refresh();
      if (!scope.contains(document.activeElement) || document.activeElement === scope) canvas.focus({ preventScroll: true });
    },
    (error) => console.error('Annotator could not decode the image:', error),
  );

  const save = () => {
    if (destroyed) return Promise.reject(new Error('Annotator is destroyed'));
    closeLabel(true, false);
    // A label drawn before its font loaded would be measured in one font and written in another
    const fonts = document.fonts.load(`600 16px ${fontFamily}`).catch(() => undefined);
    const result = Promise.all([loaded, fonts]).then(async ([decoded]) => {
      // Read after the decode, which gives a picture that must hold an aspect ratio its first crop
      const layer: AnnotationLayer = state;
      return { blob: await flattenLayer(decoded, layer, fontFamily, image.type), layer };
    });
    pendingSave = result.catch(() => undefined);
    return result;
  };

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    if (frame) cancelAnimationFrame(frame);
    const closing = label;
    label = null;
    closing?.input.remove();
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    window.removeEventListener('keydown', onKeyDown, true);
    observer.disconnect();
    stage.remove();
    // A save still in flight draws from the bitmap
    loaded.then((decoded) => pendingSave.then(() => decoded.close())).catch(() => undefined);
  };

  // A label still being typed counts: save keeps it
  const isDirty = () => JSON.stringify(state) !== opened || !!label?.input.value.trim();

  /** A control pressed while a finger still drags on the picture ends that drag first: the drag holds its shape by index. */
  const settled =
    <TArgs extends unknown[]>(act: (...args: TArgs) => void) =>
    (...args: TArgs) => {
      if (drag) cancelDrag();
      act(...args);
    };

  return {
    save,
    destroy,
    isDirty,
    setTool: settled(setTool),
    setColor: settled((color: AnnotationColor) => restyle({ color })),
    setInverted: settled((inverted: boolean) => restyle({ inverted })),
    setSize: settled((size: AnnotationSize) => restyle({ size })),
    turn: settled(turn),
    undo: settled(undo),
    removeSelection: settled(() => void removeSelection()),
    selectionSlot,
  };
};
