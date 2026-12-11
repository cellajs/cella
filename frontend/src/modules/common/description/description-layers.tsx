// review status:unreviewed

import { type ComponentProps, type ReactNode, type RefObject, useLayoutEffect, useRef } from 'react';
import type { InPlaceDescription } from '~/modules/common/description/use-in-place-description';
import { cn } from '~/utils/cn';

/** Holds the last non-empty height while the content is briefly empty: the surrounding layout does not reflow. */
function usePreservedHeight(holderRef: RefObject<HTMLElement | null>, contentRef: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const holder = holderRef.current;
    const content = contentRef.current;
    if (!holder || !content) return;

    let releaseTimer = 0;
    const hasContent = () => (content.textContent?.trim().length ?? 0) > 0 || content.querySelector('img, svg') !== null;

    // Never `offsetHeight`: a board mounts dozens of these in one commit, and each read would lay out the board again.
    const resizeObserver = new ResizeObserver(([entry]) => {
      const box = entry?.borderBoxSize[0];
      if (!box || !hasContent()) return;
      clearTimeout(releaseTimer);
      holder.style.minHeight = `${box.blockSize}px`;
    });
    resizeObserver.observe(content, { box: 'border-box' });
    const mutationObserver = new MutationObserver(() => {
      clearTimeout(releaseTimer);
      if (hasContent()) return;
      releaseTimer = window.setTimeout(() => {
        holder.style.minHeight = '';
      }, 150);
    });
    mutationObserver.observe(content, { childList: true, subtree: true, characterData: true });
    return () => {
      clearTimeout(releaseTimer);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
    };
  }, [holderRef, contentRef]);
}

interface DescriptionLayersProps extends Omit<ComponentProps<'div'>, 'onClickCapture' | 'ref'> {
  inPlace: InPlaceDescription;
  /** Gets `inPlace.onStaticReady` for its `onReady`, and `inPlace.staticOverride` where the app applies it. */
  staticView: ReactNode;
  /** Gets `inPlace.apiRef` for its `contentApiRef`, and `inPlace.onEditorReady`. */
  editor: ReactNode;
  /** Rendered outside the layers and their click capture, positioned against the description's box. */
  children?: ReactNode;
}

/** Stacks the static and the editor of a description shown in place, holding its height across their swap. */
export function DescriptionLayers({ inPlace, staticView, editor, className, children, ...props }: DescriptionLayersProps) {
  const holderRef = useRef<HTMLDivElement>(null);
  const layersRef = useRef<HTMLDivElement>(null);
  usePreservedHeight(holderRef, layersRef);

  return (
    <div ref={holderRef} className="relative">
      <div {...props} ref={layersRef} className={cn('relative', className)} onClickCapture={inPlace.onClickCapture}>
        {inPlace.staticMounted && <div className={inPlace.holding ? 'invisible absolute inset-0' : undefined}>{staticView}</div>}
        {inPlace.editorMounted && <div className={inPlace.editorInFlow ? undefined : 'invisible absolute inset-0 overflow-hidden'}>{editor}</div>}
      </div>
      {children}
    </div>
  );
}
