// review:unreviewed

import { z } from 'zod';

export const docRenderModes = ['default', 'overview', 'nodeOnly'] as const;
export type DocRenderMode = (typeof docRenderModes)[number];

/** Authored at the top of a docs page. The Vite build parses it too: this file imports only `zod`. */
export const docFrontmatterSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  order: z.number().default(0),
  renderMode: z.enum(docRenderModes).default('default'),
  /** `default` is a reading column with the heading aside; `wide` fills the frame without an aside. */
  layout: z.enum(['default', 'wide']).default('default'),
  keywords: z.string().optional(),
  draft: z.boolean().default(false),
  /** Routable but excluded from the sidebar tree and child-page lists. */
  hidden: z.boolean().default(false),
  updatedAt: z.string().optional(),
});

export type DocFrontmatter = z.infer<typeof docFrontmatterSchema>;

const docsTileSchema = z.object({
  label: z.string().min(1),
  description: z.string().optional(),
  /** Internal path (/docs/...) or absolute http(s) URL. */
  to: z.string().min(1),
});

export type DocsTile = z.infer<typeof docsTileSchema>;

const docsSectionSchema = z.object({
  id: z.enum(['apiReference', 'pages', 'links']),
  label: z.string().min(1),
  visible: z.boolean().default(true),
});

/** Authored as the frontmatter of the content root's `index.mdx`; tiles and sections render in array order. */
export const docsConfigSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  tiles: z.array(docsTileSchema).default([]),
  sections: z
    .array(docsSectionSchema)
    .default([])
    .refine((sections) => new Set(sections.map((section) => section.id)).size === sections.length, 'section ids must be unique'),
});

export type DocsConfig = z.infer<typeof docsConfigSchema>;

/** Body of the dev write-back endpoint (vite/docs-editor.ts). */
export const pageEditSchema = z.object({
  slug: z.string().min(1),
  ops: z.object({
    title: z.string().optional(),
    renderMode: z.enum(docRenderModes).optional(),
    draft: z.boolean().optional(),
    displayOrder: z.number().optional(),
    parentId: z.string().nullable().optional(),
  }),
});

export type PageEditInput = z.infer<typeof pageEditSchema>;
export type DocEditOps = PageEditInput['ops'];
