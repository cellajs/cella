// review:unreviewed

import { type RefObject, useEffect } from 'react';

/** The box a lone picture or video takes unless resized: a phone screenshot stops at 480 high. */
export const naturalShapeLimit = { width: 640, height: 480 };

/**
 * Gives a lone picture's tile the shape of the picture it shows, once that loads.
 * A block stores the size of the file it was made for, and a replaced file may have another shape.
 */
export const fitTileToPicture = (image: HTMLImageElement) => {
  const tile = image.closest<HTMLElement>('.bn-file-tile[data-natural-shape][data-type="image"]');
  if (!tile || !image.naturalWidth || !image.naturalHeight) return;
  // The browser serializes a ratio as `width / height`, also one given as a single number.
  const [width, height = 1] = tile.style.aspectRatio.split('/').map(Number);
  // A tile without a ratio already takes its picture's natural size.
  if (!width || !height) return;

  const ratio = image.naturalWidth / image.naturalHeight;
  // Within a rounding of the stored shape, the reserved box fits.
  if (Math.abs(ratio / (width / height) - 1) < 0.02) return;
  tile.style.aspectRatio = `${image.naturalWidth} / ${image.naturalHeight}`;
  // A resized picture keeps the width it was dragged to.
  if (tile.dataset.resized !== undefined) return;
  tile.style.width = `${Math.round(Math.min(image.naturalWidth, naturalShapeLimit.width, naturalShapeLimit.height * ratio))}px`;
};

/** The static render's twin of the tile's `onLoad`: fits each lone picture as it loads, and those that loaded before. */
export function useFittedPictures(containerRef: RefObject<HTMLDivElement | null>, html: string) {
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // A load event does not bubble: the capture phase hears it on the container.
    const onLoad = ({ target }: Event) => {
      if (target instanceof HTMLImageElement) fitTileToPicture(target);
    };
    container.addEventListener('load', onLoad, true);
    for (const image of container.querySelectorAll<HTMLImageElement>('.bn-file-tile-image')) if (image.complete) fitTileToPicture(image);
    return () => container.removeEventListener('load', onLoad, true);
    // New HTML brings new pictures, some loaded already.
  }, [containerRef, html]);
}
