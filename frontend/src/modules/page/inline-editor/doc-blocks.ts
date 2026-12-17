// review:unreviewed

import { z } from 'zod';

/** A typed web or email address, without the punctuation after it: Markdown links it by itself. */
export const bareLinkPattern = /(?<![\w/])(?:(?:https?:\/\/|www\.)[^\s<]*[^\s<?!.,:;*_~'"()[\]]|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)/g;

/** A run of text with one set of marks; `link.href` is the target as the Markdown source writes it. */
const inlineTextSchema = z.object({
  text: z.string(),
  marks: z.array(z.enum(['strong', 'emphasis', 'code'])),
  link: z.object({ href: z.string(), title: z.string().nullable() }).nullable(),
});

const itemSchema = z.object({
  text: z.array(inlineTextSchema),
  get lists() {
    return z.array(listSchema);
  },
});

const listSchema = z.object({
  type: z.literal('list'),
  /** First number of a numbered list, null for bullets. */
  start: z.number().nullable(),
  /** Blank lines between the items. */
  loose: z.boolean(),
  items: z.array(itemSchema),
});

const docBlockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('paragraph'), text: z.array(inlineTextSchema) }),
  z.object({ type: z.literal('heading'), depth: z.number().int().min(1).max(6), text: z.array(inlineTextSchema) }),
  listSchema,
  z.object({ type: z.literal('cell'), text: z.array(inlineTextSchema) }),
]);

export type InlineText = z.infer<typeof inlineTextSchema>;
export type DocItem = z.infer<typeof itemSchema>;
export type DocList = z.infer<typeof listSchema>;
export type DocBlock = z.infer<typeof docBlockSchema>;

/** Where an edit applies: a range of `base`, the whole file as the editor last read it. */
const editTargetSchema = z.object({ file: z.string(), base: z.string(), start: z.number().int(), end: z.number().int() });

export type EditTarget = z.infer<typeof editTargetSchema>;

/** `ref` is the `data-doc-block` value of a rendered block. */
export const openRequestSchema = z.object({ ref: z.string() });

export const openResponseSchema = z.object({ target: editTargetSchema, block: docBlockSchema });

export const saveRequestSchema = z.object({ target: editTargetSchema, content: z.array(docBlockSchema) });

/** Names a save by its `version`: the dev server holds the text it replaced. */
export const undoRequestSchema = z.object({ version: z.string() });

export const undoResponseSchema = z.object({ file: z.string() });

export const saveResponseSchema = z.discriminatedUnion('status', [
  /** The file already held this text. */
  z.object({ status: z.literal('unchanged') }),
  z.object({
    status: z.literal('saved'),
    /** Start of the `data-doc-block` value of every block once the page shows this write. */
    version: z.string(),
    /** Links to a heading this write renamed or removed, as `path:line`. */
    brokenLinks: z.array(z.string()),
  }),
  /** Someone else changed the same text: nothing is written, and `target` is the file as it is now. */
  z.object({
    status: z.literal('conflict'),
    target: editTargetSchema,
    mine: z.array(docBlockSchema),
    /** `blocks` is null when the other text holds what the editor cannot show, such as a code block. */
    theirs: z.object({ source: z.string(), blocks: z.array(docBlockSchema).nullable() }),
  }),
]);

export type OpenedBlock = z.infer<typeof openResponseSchema>;
export type SaveRequest = z.infer<typeof saveRequestSchema>;
export type UndoResponse = z.infer<typeof undoResponseSchema>;
export type SaveResponse = z.infer<typeof saveResponseSchema>;
export type SaveConflict = Extract<SaveResponse, { status: 'conflict' }>;
