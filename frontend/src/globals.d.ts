// review:reviewed by:flipvanhaaren (2026-12-12, f9ab9382)

/** `RELEASE_SHA`, else the checkout's commit, else 'unknown'; the servers report the same release. */
declare const __APP_VERSION__: string;

/** Root package.json version (release-please). */
declare const __PKG_VERSION__: string;

/** True outside production mode; gates devtools-only branches at build time. */
declare const __DEV_TOOLS__: boolean;

/** Build-time frontmatter + headings index of docs pages (vite/docs-frontmatter.ts). */
declare module 'virtual:docs-frontmatter' {
  export const docsIndex: Record<string, import('../vite/docs-frontmatter').DocPageEntry>;
}

/** Build-time search corpus: plaintext paragraphs per docs page, each anchored to its nearest heading. */
declare module 'virtual:docs-search-sections' {
  export const docsSectionsIndex: Record<string, import('../vite/docs-frontmatter').DocSection[]>;
}

/** Build-time markdown characters and words per docs page (vite/docs-frontmatter.ts). */
declare module 'virtual:docs-sizes' {
  export const docsSizes: Record<string, import('../vite/docs-frontmatter').DocSize>;
}

/** An SVG file as a React component (vite/svg-component.ts). */
declare module '*.svg?react' {
  const SvgComponent: import('react').FunctionComponent<import('react').ComponentProps<'svg'>>;
  export default SvgComponent;
}

/** The spec's `x-retention`, bundled at build time (vite/sdk-static.ts). */
declare module 'virtual:retention-schedule' {
  export const retentionSchedule: import('shared/retention-schedule').RetentionSchedule;
}
