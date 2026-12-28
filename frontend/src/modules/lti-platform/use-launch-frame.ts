// review:unreviewed

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { parseJson } from 'shared/utils/parse-json';
import { unhandled } from 'shared/utils/unhandled';
import { type FrameRequest, frameRequestSchema, type PlatformMessage } from '~/lib/embedded-messages';
import { uiStore } from '~/modules/common/ui-store';
import { type FrameFit, ltiFrameStore } from '~/modules/lti-platform/lti-frame-store';
import { type PlatformStorage, replyToStorageMessage } from '~/modules/lti-platform/platform-storage';
import { getScrollParent, viewportTopOf } from '~/utils/scroll-parent';

/** Some page layouts report more height each time they get it; a pinned frame keeps its size and has no such loop. */
const maxGrownHeight = 20_000;

/** Launch steps follow each other: a page that stays this long is the LTI tool's own. */
const settledLoadMs = 300;

/** Some LTI tools send their message as JSON text. */
function parseFrameRequest(data: unknown): FrameRequest | undefined {
  return frameRequestSchema.safeParse(typeof data === 'string' ? parseJson(data) : data).data;
}

/** Scrolls the page until the pinned frame shows its content at `scrollY`; at 0 a header still in view stays. */
function scrollContentTo(room: HTMLElement, frame: HTMLElement, scrollY: number) {
  const scroller = getScrollParent(room);
  const pinLine = viewportTopOf(scroller) + (Number.parseFloat(getComputedStyle(frame).top) || 0);
  const passed = pinLine - room.getBoundingClientRect().top;
  if (scrollY > 0 || passed > 0) scroller.scrollBy({ top: scrollY - passed, behavior: 'instant' });
}

interface LaunchFrameOptions {
  resourceLinkId: string;
  launchUrl: string | undefined;
  /** False while the frame loads ahead of its tab, or waits for the person to return to it. */
  open: boolean;
  /** The LTI tool asked for a pinned frame, as only one made for this platform does. */
  onPinned: () => void;
}

/** Sizes a launch frame by what its LTI tool sends, scrolls a pinned one, and responds to platform storage messages. */
export function useLaunchFrame({ resourceLinkId, launchUrl, open, onPinned }: LaunchFrameOptions) {
  const roomRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const loadTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const [toolOrigin, setToolOrigin] = useState<string | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [firstFit, setFirstFit] = useState<Omit<FrameFit, 'openedAt'> | null>(null);
  const [holdsFocusView, setHoldsFocusView] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [lastFit] = useState(() => {
    const fit = ltiFrameStore.getState().fitByResourceLink[resourceLinkId];
    return fit?.windowWidth === window.innerWidth ? fit : undefined;
  });

  const isOpen = useEffectEvent(() => open);
  const notePinned = useEffectEvent(onPinned);

  useEffect(() => {
    if (!launchUrl) return;
    const storage: PlatformStorage = new Map();
    let pinned = false;

    const onMessage = (event: MessageEvent) => {
      const room = roomRef.current;
      const frame = frameRef.current;
      const source = frame?.contentWindow;
      if (!room || !frame || !source || event.source !== source || event.origin === 'null') return;

      const request = parseFrameRequest(event.data);
      if (!request) {
        const reply = replyToStorageMessage(event, { frame: source, storage });
        if (reply) source.postMessage(reply.message, reply.targetOrigin);
        return;
      }

      const respond = (message: PlatformMessage) => source.postMessage(message, event.origin);
      // A sheet already covers what focus view hides
      const canFocus = getScrollParent(room) === window;

      switch (request.subject) {
        case 'embed.pin':
          pinned = true;
          notePinned();
          setToolOrigin(event.origin);
          return respond({
            subject: 'embed.pin.response',
            message_id: request.message_id,
            available_display_modes: canFocus ? ['inline', 'fullscreen'] : ['inline'],
          });
        case 'lti.frameResize': {
          const next = pinned ? request.height : Math.min(request.height, maxGrownHeight);
          setFirstFit((first) => first ?? { height: next, pinned, windowWidth: window.innerWidth });
          return setHeight(next);
        }
        case 'embed.scroll_to':
          return isOpen() ? scrollContentTo(room, frame, request.scroll_y) : undefined;
        case 'embed.request_display_mode': {
          const takesFocusView = isOpen() && canFocus && request.mode === 'fullscreen';
          setHoldsFocusView(takesFocusView);
          if (isOpen() && canFocus) window.scrollTo({ top: 0, behavior: 'instant' });
          return respond({
            subject: 'embed.request_display_mode.response',
            message_id: request.message_id,
            mode: takesFocusView ? 'fullscreen' : 'inline',
          });
        }
        default:
          return unhandled(request);
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [launchUrl]);

  // Focus view ends with the tab on screen and returns with it: the LTI tool still shows its own as on
  useEffect(() => {
    if (!open || !holdsFocusView) return;
    uiStore.getState().setFocusView(true);
    return () => uiStore.getState().setFocusView(false);
  }, [open, holdsFocusView]);

  // A tab counts as opened only once the person sees it: that is what lets it load ahead the next time
  useEffect(() => {
    if (open && firstFit) ltiFrameStore.getState().noteFit(resourceLinkId, { ...firstFit, openedAt: Date.now() });
  }, [open, firstFit, resourceLinkId]);

  useEffect(() => {
    const room = roomRef.current;
    const frame = frameRef.current;
    if (!open || !toolOrigin || !room || !frame) return;

    let sentScrollY = -1;
    // How far the frame moved down its room is how far the page scrolled past the content's top
    const sendScroll = () => {
      const scrollY = Math.round(frame.getBoundingClientRect().top - room.getBoundingClientRect().top);
      if (scrollY === sentScrollY) return;
      sentScrollY = scrollY;
      frame.contentWindow?.postMessage({ subject: 'lti.scroll', scrollY } satisfies PlatformMessage, toolOrigin);
    };
    sendScroll();

    // Captured on the document: the window scrolls a tab, its own viewport a sheet
    document.addEventListener('scroll', sendScroll, { capture: true, passive: true });
    const observer = new ResizeObserver(sendScroll);
    observer.observe(room);
    observer.observe(frame);
    return () => {
      document.removeEventListener('scroll', sendScroll, { capture: true });
      observer.disconnect();
    };
  }, [open, toolOrigin]);

  useEffect(() => () => clearTimeout(loadTimerRef.current), []);

  const onLoad = () => {
    clearTimeout(loadTimerRef.current);
    loadTimerRef.current = setTimeout(() => setLoaded(true), settledLoadMs);
  };

  return {
    roomRef,
    frameRef,
    onLoad,
    /** Pinned from the start where the last launch was, until the LTI tool's page loaded without asking. */
    pinned: toolOrigin !== null || (!loaded && lastFit?.pinned === true),
    height: height ?? lastFit?.height,
    /** A pinned page shows with its first height. */
    sized: height !== null,
    /** A page that stayed without asking to be pinned: another maker's, or the notice of a launch that stopped. */
    stayedUnpinned: loaded && toolOrigin === null,
  };
}
