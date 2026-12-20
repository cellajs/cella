// review:unreviewed

import { type presentationAnswerSchema, presentationRequestSchema, presentationSubject, readySubject } from 'shared/embedded-presentation';
import type { z } from 'zod';

type PresentationAnswer = z.input<typeof presentationAnswerSchema>;
type PresentationRequest = z.infer<typeof presentationRequestSchema>;

/** What the platform tells a framed LTI tool about how it shows now. */
export type FramePresentation = Pick<PresentationAnswer, 'color_scheme' | 'covered' | 'cover_timeout_ms'>;

interface PresentationMessageScope {
  frame: MessageEventSource | null;
  /** Read when the LTI tool asks: the cover's state changes during a launch. */
  presentation: () => FramePresentation;
}

/** A reply to post to the frame, at the origin that asked, and the subject it answers. */
interface PresentationReply {
  subject: PresentationRequest['subject'];
  message: Record<string, unknown>;
  targetOrigin: string;
}

/** The subjects `answerPresentationMessage` answers, for the `lti.capabilities` reply. */
export const presentationSubjects = presentationRequestSchema.shape.subject.options;

/**
 * Answers a framed LTI tool that asks how to present itself or says its first content shows.
 * Only the frame's messages count, from any origin but `null`: neither answer holds a secret.
 */
export function answerPresentationMessage(
  event: Pick<MessageEvent, 'data' | 'origin' | 'source'>,
  scope: PresentationMessageScope,
): PresentationReply | null {
  if (!event.source || event.source !== scope.frame || event.origin === 'null') return null;
  const request = presentationRequestSchema.safeParse(event.data);
  if (!request.success) return null;
  const { subject, message_id } = request.data;

  const answer = { subject: `${subject}.response`, message_id };
  if (subject === readySubject) return { subject, message: answer, targetOrigin: event.origin };
  const message: PresentationAnswer = { ...answer, subject: `${presentationSubject}.response`, ...scope.presentation() };
  return { subject, message, targetOrigin: event.origin };
}
