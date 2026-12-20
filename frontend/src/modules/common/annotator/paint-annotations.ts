// review:unreviewed

import {
  type AnnotationColor,
  type AnnotationLayer,
  type AnnotationShape,
  type AnnotationSize,
  annotationColors,
  clampRect,
  normalize,
  type Point,
  type Rect,
  type StyledShape,
  type Turns,
} from '~/modules/common/annotator/annotation-layer';

/** A decoded picture after its quarter turns, with a small copy the hidden areas read their colour from. */
export interface TurnedPicture {
  image: CanvasImageSource;
  width: number;
  height: number;
  turns: Turns;
  sample: ImageData;
}

/** A label's font over the longer side of the picture, per size. */
const fontShares = { small: 0.016, medium: 0.022, large: 0.032 } satisfies Record<AnnotationSize, number>;
/** A stroke's width over the font of its size: 0.35 % of the longer side at medium. */
const strokeShare = 0.16;
const penShare = 1.5;
const jpegQuality = 0.92;
/** The longer side of the copy a hidden area averages. */
const sampleSidePx = 256;

const ink = { dark: annotationColors.black, light: annotationColors.white };

/** The text a fill carries, whichever of the two contrasts more: dark on every colour of the palette but black. */
export const textOn = (color: AnnotationColor) => (color === 'black' ? ink.light : ink.dark);

const fontSizeOf = ({ unit, size }: Pick<StyledShape, 'unit' | 'size'>) => Math.max(8, Math.round(unit * fontShares[size]));
const strokeOf = (shape: Pick<StyledShape, 'unit' | 'size'>) => Math.max(2, Math.round(fontSizeOf(shape) * strokeShare));

type LabelStyle = Pick<StyledShape, 'unit' | 'size'>;

/** A label's font and box: the height is 1.6 times the font, the padding 0.6 times. */
export const labelMetrics = (style: LabelStyle, fontFamily: string) => {
  const fontSize = fontSizeOf(style);
  return { fontSize, font: `600 ${fontSize}px ${fontFamily}`, height: Math.round(fontSize * 1.6), padding: Math.round(fontSize * 0.6) };
};

const createSurface = (width: number, height: number) => {
  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  const context = surface.getContext('2d');
  if (!context) throw new Error('Canvas 2D is unavailable');
  return { surface, context };
};

/** A phone's Safari draws nothing on a canvas above this area, and throws no error for it. */
const safeCanvasArea = 16_777_216;

/** Whether a canvas of this size takes a drawing: a pixel drawn in its far corner reads back. */
const holdsDrawing = (width: number, height: number) => {
  try {
    const { surface, context } = createSurface(width, height);
    context.fillRect(width - 1, height - 1, 1, 1);
    const probe = createSurface(1, 1).context;
    probe.drawImage(surface, width - 1, height - 1, 1, 1, 0, 0, 1, 1);
    return probe.getImageData(0, 0, 1, 1).data[3] > 0;
  } catch {
    return false;
  }
};

/** Decodes a picture, scaled down to the largest area this browser's canvas draws where one of its own size stays empty. */
export const decodePicture = async (image: Blob) => {
  const bitmap = await createImageBitmap(image);
  const area = bitmap.width * bitmap.height;
  if (area <= safeCanvasArea || holdsDrawing(bitmap.width, bitmap.height)) return bitmap;
  const share = Math.sqrt(safeCanvasArea / area);
  const { surface, context } = createSurface(Math.floor(bitmap.width * share), Math.floor(bitmap.height * share));
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, surface.width, surface.height);
  bitmap.close();
  return createImageBitmap(surface);
};

const measuring = () => createSurface(1, 1).context;
let measureContext: CanvasRenderingContext2D | null = null;

/** The size of a label that holds `text`, in picture pixels. */
export const labelSize = (text: string, style: LabelStyle, fontFamily: string) => {
  measureContext ??= measuring();
  const { font, height, padding } = labelMetrics(style, fontFamily);
  measureContext.font = font;
  return { width: Math.round(measureContext.measureText(text).width + padding * 2), height };
};

/** The picture after `turns` quarter turns clockwise: the bitmap itself when it stays upright. */
export const turnPicture = (bitmap: ImageBitmap, turns: Turns): TurnedPicture => {
  const sideways = turns % 2 === 1;
  const width = sideways ? bitmap.height : bitmap.width;
  const height = sideways ? bitmap.width : bitmap.height;
  const drawTurned = (context: CanvasRenderingContext2D, scale: number) => {
    context.save();
    context.scale(scale, scale);
    context.translate(width / 2, height / 2);
    context.rotate((turns * Math.PI) / 2);
    context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
    context.restore();
  };

  let image: CanvasImageSource = bitmap;
  if (turns) {
    const turned = createSurface(width, height);
    drawTurned(turned.context, 1);
    image = turned.surface;
  }
  const scale = Math.min(1, sampleSidePx / Math.max(width, height));
  const small = createSurface(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  small.context.imageSmoothingQuality = 'high';
  drawTurned(small.context, small.surface.width / width);
  return { image, width, height, turns, sample: small.context.getImageData(0, 0, small.surface.width, small.surface.height) };
};

/** The average colour of an area of the picture, which a hidden area fills with: nothing of what was under it stays. */
const averageColor = ({ sample, width, height }: TurnedPicture, rect: Rect) => {
  const area = clampRect(
    {
      x: (rect.x * sample.width) / width,
      y: (rect.y * sample.height) / height,
      width: (rect.width * sample.width) / width,
      height: (rect.height * sample.height) / height,
    },
    { x: 0, y: 0, width: sample.width - 1, height: sample.height - 1 },
  );
  let [red, green, blue, weight] = [0, 0, 0, 0];
  for (let y = area.y; y <= area.y + area.height; y++) {
    for (let x = area.x; x <= area.x + area.width; x++) {
      const at = (y * sample.width + x) * 4;
      const alpha = sample.data[at + 3];
      red += sample.data[at] * alpha;
      green += sample.data[at + 1] * alpha;
      blue += sample.data[at + 2] * alpha;
      weight += alpha;
    }
  }
  // A see-through area still gets a fill: the file must not show what a later background brings out
  if (!weight) return '#808080';
  return `rgb(${Math.round(red / weight)} ${Math.round(green / weight)} ${Math.round(blue / weight)})`;
};

/** A dark stroke gets a light halo and a light stroke a dark one, to read on any picture. */
const haloOf = (color: AnnotationColor) => (textOn(color) === ink.dark ? 'rgb(23 23 26 / 0.55)' : 'rgb(255 255 255 / 0.7)');
const haloWidth = (stroke: number) => Math.max(2, Math.round(stroke * 0.75));

const stroked = (context: CanvasRenderingContext2D, color: AnnotationColor, width: number, path: () => void) => {
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.strokeStyle = haloOf(color);
  context.lineWidth = width + haloWidth(width);
  path();
  context.stroke();
  context.strokeStyle = annotationColors[color];
  context.lineWidth = width;
  path();
  context.stroke();
};

const paintArrow = (context: CanvasRenderingContext2D, shape: Extract<AnnotationShape, { type: 'arrow' }>) => {
  const stroke = strokeOf(shape);
  const end = { x: shape.x + shape.width, y: shape.y + shape.height };
  const angle = Math.atan2(shape.height, shape.width);
  const head = Math.min(stroke * 4.5, Math.hypot(shape.width, shape.height) * 0.6);
  const spread = Math.PI / 7;
  const tip = () => {
    context.beginPath();
    context.moveTo(end.x, end.y);
    context.lineTo(end.x - head * Math.cos(angle - spread), end.y - head * Math.sin(angle - spread));
    context.lineTo(end.x - head * Math.cos(angle + spread), end.y - head * Math.sin(angle + spread));
    context.closePath();
  };
  stroked(context, shape.color, stroke, () => {
    context.beginPath();
    context.moveTo(shape.x, shape.y);
    // The shaft stops inside the head: its round cap never shows past the tip
    context.lineTo(end.x - Math.cos(angle) * head * 0.7, end.y - Math.sin(angle) * head * 0.7);
  });
  context.strokeStyle = haloOf(shape.color);
  context.lineWidth = haloWidth(stroke);
  tip();
  context.stroke();
  context.fillStyle = annotationColors[shape.color];
  tip();
  context.fill();
};

const paintPen = (context: CanvasRenderingContext2D, shape: Extract<AnnotationShape, { type: 'pen' }>) => {
  const at = ({ x, y }: Point): [number, number] => [shape.x + x, shape.y + y];
  const [first, ...rest] = shape.points;
  if (!first) return;
  stroked(context, shape.color, Math.round(strokeOf(shape) * penShare), () => {
    context.beginPath();
    context.moveTo(...at(first));
    // Each point steers a curve to the middle of the next two: a path of straight segments would show its corners
    for (let index = 0; index < rest.length - 1; index++) {
      const [x, y] = at(rest[index]);
      const [nextX, nextY] = at(rest[index + 1]);
      context.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
    }
    context.lineTo(...at(rest.at(-1) ?? first));
  });
};

const paintLabel = (context: CanvasRenderingContext2D, shape: Extract<AnnotationShape, { type: 'text' }>, fontFamily: string) => {
  const { fontSize, font, padding } = labelMetrics(shape, fontFamily);
  const text = textOn(shape.color);
  const pill = (inset: number) => {
    context.beginPath();
    context.roundRect(shape.x + inset, shape.y + inset, shape.width - inset * 2, shape.height - inset * 2, shape.height / 2);
  };
  context.save();
  context.shadowColor = 'rgb(0 0 0 / 0.35)';
  context.shadowBlur = Math.round(fontSize * 0.4);
  context.shadowOffsetY = Math.round(fontSize * 0.08);
  context.fillStyle = annotationColors[shape.color];
  pill(0);
  context.fill();
  context.restore();
  // A hairline in the text's colour keeps a white label apart from a white picture
  const hairline = Math.max(1, fontSize / 24);
  context.strokeStyle = text === ink.dark ? 'rgb(23 23 26 / 0.25)' : 'rgb(255 255 255 / 0.35)';
  context.lineWidth = hairline;
  pill(hairline / 2);
  context.stroke();
  context.fillStyle = text;
  context.font = font;
  context.textBaseline = 'middle';
  context.fillText(shape.text, shape.x + padding, shape.y + shape.height / 2 + fontSize * 0.04);
};

/** Paints the shapes over the picture a context already holds. */
export const paintShapes = (context: CanvasRenderingContext2D, picture: TurnedPicture, shapes: AnnotationShape[], fontFamily: string) => {
  context.save();
  // Hidden areas first: a shape drawn over one stays in sight
  for (const shape of shapes) {
    if (shape.type !== 'hide') continue;
    const area = normalize(shape);
    context.fillStyle = averageColor(picture, area);
    context.beginPath();
    context.roundRect(area.x, area.y, area.width, area.height, Math.min(shape.unit * 0.003, area.width / 2, area.height / 2));
    context.fill();
  }
  for (const shape of shapes) {
    if (shape.type === 'box') {
      const area = normalize(shape);
      const stroke = strokeOf(shape);
      stroked(context, shape.color, stroke, () => {
        context.beginPath();
        context.roundRect(area.x, area.y, area.width, area.height, Math.min(stroke * 1.5, area.width / 2, area.height / 2));
      });
    } else if (shape.type === 'arrow') paintArrow(context, shape);
    else if (shape.type === 'pen') paintPen(context, shape);
    else if (shape.type === 'text') paintLabel(context, shape, fontFamily);
  }
  context.restore();
};

/** The type a flattened picture is written as: a picture that can be see-through keeps that, a photo stays a JPEG. */
const exportTypeOf = (sourceType: string) => {
  if (sourceType === 'image/jpeg' || sourceType === 'image/bmp') return 'image/jpeg';
  return sourceType === 'image/webp' ? 'image/webp' : 'image/png';
};

const toBlob = (surface: HTMLCanvasElement, type: string) =>
  new Promise<Blob>((resolve, reject) =>
    surface.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Canvas export failed'))), type, jpegQuality),
  );

/** The picture, its turns, shapes and crop as one file at the picture's own pixel size: a PNG where the browser cannot write the type asked for. */
export const flattenLayer = async (bitmap: ImageBitmap, layer: AnnotationLayer, fontFamily: string, sourceType: string): Promise<Blob> => {
  const picture = turnPicture(bitmap, layer.turns);
  const full = createSurface(picture.width, picture.height);
  full.context.drawImage(picture.image, 0, 0);
  paintShapes(full.context, picture, layer.shapes, fontFamily);
  const type = exportTypeOf(sourceType);
  const crop = layer.crop && clampRect(layer.crop, { x: 0, y: 0, width: picture.width, height: picture.height });
  if (!crop || crop.width < 1 || crop.height < 1) return toBlob(full.surface, type);
  const cropped = createSurface(crop.width, crop.height);
  cropped.context.drawImage(full.surface, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
  return toBlob(cropped.surface, type);
};
