// review:unreviewed

import { create } from 'zustand';
import { type DisplayMode, type FrameRequest, platformMessageSchema } from '~/lib/embedded-messages';

interface EmbeddedFrameState {
  /** Empty until a platform that knows `embed.pin` responds. */
  displayModes: DisplayMode[];
}

export const useEmbeddedFrameStore = create<EmbeddedFrameState>()(() => ({ displayModes: [] }));

let platformOrigin: string | null = null;
let contentShown = false;
let contentNode: HTMLElement | null = null;
/** The scroll position both pages agree on: another one means this page scrolled by itself. */
let agreedScrollY = 0;

const modeRequests = new Map<string | number, (mode: DisplayMode) => void>();

// The first message goes to any origin: it asks to pin and says nothing about the page.
const post = (message: FrameRequest) => window.parent.postMessage(message, platformOrigin ?? '*');

// Measured here: a page out of view on another site gets no resize events.
const sendHeight = () => {
  const height = contentNode ? Math.ceil(contentNode.getBoundingClientRect().height) : 0;
  if (contentShown && height > 0) post({ subject: 'lti.frameResize', height });
};

function reportOwnScroll() {
  if (Math.abs(window.scrollY - agreedScrollY) < 1) return;
  agreedScrollY = window.scrollY;
  post({ subject: 'embed.scroll_to', scroll_y: agreedScrollY });
}

/** Resolves once the platform pins the frame, which one that does not know the message never does. */
export function pinToPlatform(): Promise<void> {
  return new Promise((resolve) => {
    window.addEventListener('message', (event) => {
      if (event.source !== window.parent) return;
      const { data: message } = platformMessageSchema.safeParse(event.data);
      if (!message) return;

      if (message.subject === 'lti.scroll') {
        window.scrollTo({ top: message.scrollY, behavior: 'instant' });
        // Read back: a page still loading is shorter than the position asks
        agreedScrollY = window.scrollY;
        return;
      }
      if (message.subject === 'embed.request_display_mode.response') {
        modeRequests.get(message.message_id)?.(message.mode);
        modeRequests.delete(message.message_id);
        return;
      }
      platformOrigin = event.origin;
      useEmbeddedFrameStore.setState({ displayModes: message.available_display_modes });
      window.addEventListener('scroll', reportOwnScroll, { passive: true });
      resolve();
    });
    post({ subject: 'embed.pin', message_id: crypto.randomUUID() });
  });
}

/** The first height also tells the platform to show the frame. */
export function showInFrame() {
  contentShown = true;
  sendHeight();
}

/** Callback ref for the element that holds the page's content. */
export function followContentHeight(node: HTMLElement | null) {
  contentNode = node;
  if (!node) return;
  const observer = new ResizeObserver(sendHeight);
  observer.observe(node);
  return () => observer.disconnect();
}

/** Resolves with the mode the platform set, which may be another than the one asked. */
export function requestDisplayMode(mode: DisplayMode): Promise<DisplayMode> {
  const messageId = crypto.randomUUID();
  return new Promise((resolve) => {
    modeRequests.set(messageId, resolve);
    post({ subject: 'embed.request_display_mode', message_id: messageId, mode });
  });
}
