// review status:unreviewed

import Autoplay from 'embla-carousel-autoplay';
import { PauseIcon, PlayIcon } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CarouselItemData } from '~/modules/attachment/attachment-viewer';
import { openAttachmentDialog } from '~/modules/attachment/dialog/open-attachment-dialog';
import { Button } from '~/modules/ui/button';
import { Carousel, type CarouselApi, CarouselContent, CarouselDots, CarouselItem, CarouselNext, CarouselPrevious } from '~/modules/ui/carousel';
import { cn } from '~/utils/cn';

interface MockupCarouselProps {
  items: CarouselItemData[];
  /** Classes of each slide, such as the device screen's rounded corners. */
  containerClassName?: string;
}

/** The device mockup's screenshots: autoplay, dots, and a click that opens the slide in the attachment viewer. */
export function MockupCarousel({ items, containerClassName }: MockupCarouselProps) {
  const { t } = useTranslation();
  const nextButtonRef = useRef<HTMLButtonElement>(null);

  // Autoplay pauses under the pointer or keyboard focus; with reduced motion it starts only from the play control.
  const reducedMotion = useReducedMotion();
  const apiRef = useRef<CarouselApi>(undefined);
  const [autoplaying, setAutoplaying] = useState(false);
  const toggleAutoplay = () => {
    const autoplay = apiRef.current?.plugins().autoplay;
    if (autoplaying) autoplay?.stop();
    else autoplay?.play();
  };

  // The plugin emits before it flips its flag: the event names the new state, `isPlaying()` only the initial one.
  const handleSetApi = (api: CarouselApi) => {
    if (!api) return;
    apiRef.current = api;
    api.on('autoplay:play', () => setAutoplaying(true)).on('autoplay:stop', () => setAutoplaying(false));
    setAutoplaying(api.plugins().autoplay?.isPlaying() ?? false);
  };

  if (!items.length) return null;

  return (
    <Carousel
      opts={{ duration: 20, loop: true, watchDrag: items.length > 1 }}
      plugins={[
        Autoplay({
          delay: 4000,
          stopOnInteraction: !!reducedMotion,
          stopOnMouseEnter: true,
          playOnInit: !reducedMotion,
          // The arrows and dots sit beside Embla's viewport: hover is read on the carousel around all three
          rootNode: (viewport) => viewport.parentElement,
        }),
      ]}
      className="group/carousel size-full"
      setApi={handleSetApi}
    >
      <CarouselContent className="h-full">
        {items.map(({ id, url, name, filename }, index) => (
          <CarouselItem key={id} onClick={() => openAttachmentDialog({ attachmentIndex: index, attachments: items, triggerRef: nextButtonRef })}>
            <div className={cn('relative flex h-full items-center justify-center overflow-hidden', containerClassName)}>
              <img src={url} alt={name || filename || t('c:attachment')} className="size-full" />
            </div>
          </CarouselItem>
        ))}
      </CarouselContent>

      {items.length > 1 && (
        <>
          <CarouselPrevious className="shadow-floating left-4 size-11 opacity-0 transition-opacity group-hover/carousel:opacity-100 focus-visible:opacity-100 lg:left-8 [&_svg]:size-5" />
          {/* `--carousel-hidden-end` is the slide share a parent pushes off screen; the arrow keeps clear of it. */}
          <CarouselNext
            ref={nextButtonRef}
            className="shadow-floating right-[calc(1rem+var(--carousel-hidden-end,0%))] size-11 opacity-0 transition-opacity group-hover/carousel:opacity-100 focus-visible:opacity-100 lg:right-[calc(2rem+var(--carousel-hidden-end,0%))] [&_svg]:size-5"
          />
        </>
      )}
      <div className="relative mx-auto mt-[calc(1.5rem+2%)] w-fit">
        <CarouselDots size="sm" gap="lg" />
        {/* Reduced motion only: autoplay starts from this control, and a pause holds until it is pressed again. */}
        {items.length > 1 && reducedMotion && (
          <Button
            variant="ghost"
            size="micro"
            aria-label={t(autoplaying ? 'c:pause' : 'c:play')}
            onClick={toggleAutoplay}
            className="text-muted-foreground hover:text-foreground absolute top-1/2 left-full z-10 ml-3 size-6 -translate-y-1/2 rounded-full p-0"
          >
            {autoplaying ? <PauseIcon className="size-3" /> : <PlayIcon className="size-3" />}
          </Button>
        )}
      </div>
    </Carousel>
  );
}
