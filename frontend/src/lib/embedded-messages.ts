// review:unreviewed

import { z } from 'zod';

// The shape is the 1EdTech LTI Client Side postMessages draft's: a response repeats `message_id` and ends its subject in `.response`.
const messageIdSchema = z.union([z.string().max(64), z.number()]);

/** MCP Apps' words: `fullscreen` is the platform's focus view, `inline` the page with everything around it. */
const displayModeSchema = z.enum(['inline', 'fullscreen']);
export type DisplayMode = z.infer<typeof displayModeSchema>;

/** What a page in the frame sends. Canvas and other platforms know `lti.frameResize` too, and some LTI tools send its height as text. */
export const frameRequestSchema = z.discriminatedUnion('subject', [
  z.object({ subject: z.literal('lti.frameResize'), height: z.coerce.number().positive() }),
  /** Asks for a frame of the window's size that stays in view, while the platform's page scrolls the content in it. */
  z.object({ subject: z.literal('embed.pin'), message_id: messageIdSchema }),
  /** The page scrolled by itself, to a focused field for example: the platform's page follows. */
  z.object({ subject: z.literal('embed.scroll_to'), scroll_y: z.number().nonnegative() }),
  z.object({ subject: z.literal('embed.request_display_mode'), message_id: messageIdSchema, mode: displayModeSchema }),
]);
export type FrameRequest = z.infer<typeof frameRequestSchema>;

/** What the platform sends to a pinned page. */
export const platformMessageSchema = z.discriminatedUnion('subject', [
  /** `scrollY` counts from the top of the page in the frame. */
  z.object({ subject: z.literal('lti.scroll'), scrollY: z.number() }),
  z.object({ subject: z.literal('embed.pin.response'), message_id: messageIdSchema, available_display_modes: z.array(displayModeSchema) }),
  z.object({ subject: z.literal('embed.request_display_mode.response'), message_id: messageIdSchema, mode: displayModeSchema }),
]);
export type PlatformMessage = z.infer<typeof platformMessageSchema>;

/** The subjects a platform lists in its `lti.capabilities` response. */
export const frameRequestSubjects = frameRequestSchema.options.map(({ shape }) => shape.subject.value);
