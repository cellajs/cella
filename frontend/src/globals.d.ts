/// <reference types="vite-plugin-svgr/client" />
/** The release the servers report too: `RELEASE_SHA`, else the checkout's commit, else 'unknown'; the monitoring SDK's `release`. */
declare const __APP_VERSION__: string;

/** Root package.json version (release-please), shown on the docs landing page and in the info panel. */
declare const __PKG_VERSION__: string;

/** True outside production mode; gates devtools-only branches at build time. */
declare const __DEV_TOOLS__: boolean;

/** Build-time frontmatter + headings index of docs pages (vite/docs-frontmatter.ts). */
declare module 'virtual:docs-frontmatter' {
  export const docsIndex: Record<string, import('../vite/docs-frontmatter').DocPageEntry>;
}

/**
 * Build-time search corpus: plaintext body paragraphs per docs page, anchored to their nearest heading by bare anchor id
 * (vite/docs-frontmatter.ts). Only the lazy docs search engine imports this.
 */
declare module 'virtual:docs-search-sections' {
  export const docsSectionsIndex: Record<string, import('../vite/docs-frontmatter').DocSection[]>;
}

/** Build-time markdown characters and words per docs page (vite/docs-frontmatter.ts). Only the lazy pages table imports this. */
declare module 'virtual:docs-sizes' {
  export const docsSizes: Record<string, import('../vite/docs-frontmatter').DocSize>;
}

/** The spec's `x-retention`, bundled at build time (vite/sdk-static.ts). */
declare module 'virtual:retention-schedule' {
  export const retentionSchedule: import('shared/retention-schedule').RetentionSchedule;
}
