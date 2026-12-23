// review:unreviewed

import { MinusIcon, PlusIcon, RefreshCwIcon, RotateCwSquareIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useEventListener } from '~/hooks/use-event-listener';
import { usePanZoom } from '~/modules/attachment/render/use-pan-zoom';
import { PictureControlButton } from '~/modules/common/picture-control-button';
import { ButtonGroup } from '~/modules/ui/button-group';

interface RenderImageProps {
  image: string;
  alt?: string;
  active?: boolean;
  /** Called on a tap beside the image: the image fits its content, so a letterbox tap misses it. */
  onBackdropClick?: () => void;
}

/** Pixels one arrow key moves the zoomed image. */
const panStep = 120;

/** Arrow keys move the view like a scroll: left brings the image's left side into view. */
const panKeys: Record<string, [number, number]> = {
  ArrowLeft: [panStep, 0],
  ArrowRight: [-panStep, 0],
  ArrowUp: [0, panStep],
  ArrowDown: [0, -panStep],
};

export function RenderImage({ image, alt, active, onBackdropClick }: RenderImageProps) {
  const { t } = useTranslation();
  const { rotation, zoomed, panBy, panProps, layerStyle, zoomIn, zoomOut, rotateRight, reset } = usePanZoom(onBackdropClick);

  // Only the shown slide pans: the carousel leaves the arrow keys to a slide with `data-carousel-hold`.
  useEventListener(
    'keydown',
    (event) => {
      const step = panKeys[event.key];
      if (!step) return;
      event.preventDefault();
      panBy(...step);
    },
    { enabled: zoomed && !!active, capture: true },
  );

  return (
    <>
      {active && (
        <ButtonGroup className="absolute bottom-3 left-1/2 z-20 -translate-x-1/2 rounded-md shadow-xs max-sm:hidden">
          <PictureControlButton label={t('c:zoom_in')} onClick={zoomIn}>
            <PlusIcon className="size-5" />
          </PictureControlButton>
          <PictureControlButton label={t('c:zoom_out')} onClick={zoomOut}>
            <MinusIcon className="size-5" />
          </PictureControlButton>
          <PictureControlButton label={t('c:rotate_right')} onClick={rotateRight}>
            <RotateCwSquareIcon className="size-5" />
          </PictureControlButton>
          <PictureControlButton label={t('c:reset')} onClick={reset}>
            <RefreshCwIcon className="size-5" />
          </PictureControlButton>
        </ButtonGroup>
      )}

      <div data-carousel-hold={zoomed || undefined} className="flex size-full items-center justify-center" {...panProps}>
        <div className="flex size-full items-center justify-center" style={layerStyle}>
          <img style={{ transform: `rotate(${rotation * 90}deg)` }} className="max-h-full max-w-full object-contain" src={image} alt={alt} />
        </div>
      </div>
    </>
  );
}
