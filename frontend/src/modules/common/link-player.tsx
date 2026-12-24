// review:unreviewed

import { useEffect, useRef } from 'react';

/** The player may run its scripts, go full screen and open its own site in a new browser tab, nothing more. */
const playerSandbox = 'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox';

/**
 * Adds the frame of the video player a link card identifies to `container`, without autoplay: the player shows its own play button.
 * Every attribute is set before the frame joins the page: Chromium loads a `credentialless` frame without the player site's cookies.
 */
export const mountLinkPlayer = (container: Element, src: string, title: string): HTMLIFrameElement => {
  const frame = document.createElement('iframe');
  frame.setAttribute('credentialless', '');
  frame.setAttribute('sandbox', playerSandbox);
  frame.allow = 'fullscreen; picture-in-picture; encrypted-media';
  // The player's site learns the app's origin, never the page: YouTube rejects a frame that sends no referrer.
  frame.referrerPolicy = 'strict-origin';
  frame.allowFullscreen = true;
  frame.title = title;
  frame.className = 'block size-full border-0';
  frame.src = src;
  container.append(frame);
  return frame;
};

interface LinkPlayerProps {
  src: string;
  title: string;
  className?: string;
}

/** A link card's video player, which loads only once the reader pressed play. */
export function LinkPlayer({ src, title, className }: LinkPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!containerRef.current) return;
    const frame = mountLinkPlayer(containerRef.current, src, title);
    return () => frame.remove();
  }, [src, title]);
  return <div ref={containerRef} className={className} />;
}
