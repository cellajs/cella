// review:unreviewed

import {
  presentationAnswerSchema,
  presentationChangeSchema,
  type presentationRequestSchema,
  presentationSubject,
  readySubject,
} from 'shared/embedded-presentation';
import type { z } from 'zod';

type PresentationRequest = z.input<typeof presentationRequestSchema>;
type PresentationAnswer = z.infer<typeof presentationAnswerSchema>;

/** A platform that knows the question answers within its message handler; any other page never does. */
const answerWaitMs = 1000;

let lastMessageId = 0;

/** To any origin: the page around the frame is not known here, and neither message holds a secret. */
const sendToPlatform = (subject: PresentationRequest['subject']) => {
  const message: PresentationRequest = { subject, message_id: String(++lastMessageId) };
  window.parent.postMessage(message, '*');
  return message.message_id;
};

/** Asks the page around the frame how this app shows there; null when it gives no answer. */
export const askPresentation = () =>
  new Promise<PresentationAnswer | null>((resolve) => {
    const messageId = sendToPlatform(presentationSubject);
    const settle = (answer: PresentationAnswer | null) => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
      resolve(answer);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent) return;
      const answer = presentationAnswerSchema.safeParse(event.data);
      if (answer.success && answer.data.message_id === messageId) settle(answer.data);
    };
    const timer = window.setTimeout(() => settle(null), answerWaitMs);
    window.addEventListener('message', onMessage);
  });

/** Calls `listener` each time the page around the frame changes its color scheme, for as long as this page lives. */
export const onPresentationChange = (listener: (colorScheme: PresentationAnswer['color_scheme']) => void) => {
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return;
    const change = presentationChangeSchema.safeParse(event.data);
    if (change.success) listener(change.data.color_scheme);
  });
};

/** Tells the page around the frame that this app's first content shows: it lifts its loader. */
export const sayReady = () => {
  sendToPlatform(readySubject);
};
