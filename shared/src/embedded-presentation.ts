// review:unreviewed

import { z } from 'zod';

/** A framed app asks the page around it how to present itself; the question also promises the ready message. */
export const presentationSubject = 'embed.presentation';

/** A framed app tells the page around it that its first content shows. */
export const readySubject = 'embed.ready';

/** The page around the frame tells an app that asked that its color scheme changed. */
export const presentationChangedSubject = 'embed.presentation.changed';

const messageIdSchema = z.union([z.string().max(64), z.number()]);
const colorSchemeSchema = z.enum(['light', 'dark']);

/** What a framed app sends, in the shape of the LTI Client Side postMessages draft; the answer's subject ends in `.response`. */
export const presentationRequestSchema = z.object({
  subject: z.enum([presentationSubject, readySubject]),
  message_id: messageIdSchema,
});

export const presentationAnswerSchema = z.object({
  subject: z.literal(`${presentationSubject}.response`),
  message_id: messageIdSchema,
  color_scheme: colorSchemeSchema,
  /** The page around the frame shows its own loader over it until the ready message. */
  covered: z.boolean(),
  /** The longest the loader still stays without a ready message; 0 when not covered. */
  cover_timeout_ms: z.number(),
});

export const presentationChangeSchema = z.object({
  subject: z.literal(presentationChangedSubject),
  color_scheme: colorSchemeSchema,
});
