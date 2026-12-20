// review:unreviewed

export interface Point {
  x: number;
  y: number;
}

/** A rectangle by its top left corner and size. */
export interface Rect extends Point {
  width: number;
  height: number;
}

/** Drawn into the saved file: fixed values, the same in either theme. */
export const annotationColors = {
  white: '#ffffff',
  black: '#17171a',
  red: '#e5484d',
  yellow: '#ffd60a',
  green: '#30a46c',
  blue: '#067df7',
  orange: '#e0570a',
} as const;

export type AnnotationColor = keyof typeof annotationColors;

export const annotationSizes = ['small', 'medium', 'large'] as const;

export type AnnotationSize = (typeof annotationSizes)[number];

/** Shapes a layer holds at most, and the length of a label's words. */
export const annotationLimits = { shapeCount: 100, textLength: 200 } as const;

interface Placed extends Rect {
  /** The longer side of the picture as it showed when the shape was drawn, in picture pixels: a stroke and a label size from it. */
  unit: number;
}

interface Styled extends Placed {
  color: AnnotationColor;
  size: AnnotationSize;
}

/**
 * A shape over a picture, in the pixels of the turned picture. An arrow runs from (x, y) to (x + width, y + height),
 * which makes its width and height negative when it points left or up.
 */
export type AnnotationShape =
  | (Placed & { type: 'hide' })
  | (Styled & { type: 'box' })
  | (Styled & { type: 'arrow' })
  | (Styled & { type: 'text'; text: string })
  /** `points` count from (x, y), and width and height span them. */
  | (Styled & { type: 'pen'; points: Point[] });

export type StyledShape = Exclude<AnnotationShape, { type: 'hide' }>;

/** Quarter turns clockwise. */
export type Turns = 0 | 1 | 2 | 3;

/** What an edit drew over a picture: kept beside a file that waits for its upload, which reopens the shapes. */
export interface AnnotationLayer {
  shapes: AnnotationShape[];
  turns: Turns;
  /** In the turned picture's pixels. */
  crop?: Rect;
}

export const isStyled = (shape: AnnotationShape): shape is StyledShape => shape.type !== 'hide';

export const normalize = (rect: Rect): Rect => ({
  x: Math.min(rect.x, rect.x + rect.width),
  y: Math.min(rect.y, rect.y + rect.height),
  width: Math.abs(rect.width),
  height: Math.abs(rect.height),
});

export const rounded = <TRect extends Rect>(rect: TRect): TRect => ({
  ...rect,
  x: Math.round(rect.x),
  y: Math.round(rect.y),
  width: Math.round(rect.width),
  height: Math.round(rect.height),
});

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** The part of `rect` inside `bounds`, in whole pixels. */
export const clampRect = (rect: Rect, bounds: Rect): Rect => {
  const area = normalize(rect);
  const x = clamp(Math.round(area.x), bounds.x, bounds.x + bounds.width);
  const y = clamp(Math.round(area.y), bounds.y, bounds.y + bounds.height);
  return {
    x,
    y,
    width: clamp(Math.round(area.x + area.width), x, bounds.x + bounds.width) - x,
    height: clamp(Math.round(area.y + area.height), y, bounds.y + bounds.height) - y,
  };
};

/** `rect` moved, at its own size, to where it fits inside `bounds`. */
export const keepInside = <TRect extends Rect>(rect: TRect, bounds: Rect): TRect => ({
  ...rect,
  x: clamp(rect.x, bounds.x, Math.max(bounds.x, bounds.x + bounds.width - rect.width)),
  y: clamp(rect.y, bounds.y, Math.max(bounds.y, bounds.y + bounds.height - rect.height)),
});

/** A point of a picture `height` tall, after a quarter turn clockwise. */
const turnPoint = ({ x, y }: Point, height: number): Point => ({ x: height - y, y: x });

/** An upright rectangle of a picture `height` tall, after a quarter turn clockwise. */
export const turnRect = (rect: Rect, height: number): Rect => {
  const area = normalize(rect);
  return { x: height - area.y - area.height, y: area.x, width: area.height, height: area.width };
};

/** A shape of a picture `height` tall, after a quarter turn clockwise: a label keeps its middle and stays upright. */
export const turnShape = (shape: AnnotationShape, height: number): AnnotationShape => {
  if (shape.type === 'arrow') return { ...shape, ...turnPoint(shape, height), width: -shape.height, height: shape.width };
  if (shape.type === 'text') {
    const middle = turnPoint({ x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 }, height);
    return { ...shape, x: Math.round(middle.x - shape.width / 2), y: Math.round(middle.y - shape.height / 2) };
  }
  const area = turnRect(shape, height);
  if (shape.type !== 'pen') return { ...shape, ...area };
  // A point's offset from the old corner, turned, counts from the new corner: the old bottom left
  return { ...shape, ...area, points: shape.points.map(({ x, y }) => ({ x: shape.height - y, y: x })) };
};
