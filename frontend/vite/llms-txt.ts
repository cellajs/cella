// review:reviewed by:flipvanhaaren (2026-12-14, b5e9c9e4)

import path from 'node:path';
import { isRecord } from 'shared/utils/as-record';
import { type RepoLinkOptions, relativeRepoLink } from './remark-link-repo-paths.ts';

export interface LlmsOptions extends RepoLinkOptions {
  /** The H1: the app name. */
  name: string;
  /** The summary blockquote under the H1. */
  description: string;
  /** Origin every link points at, e.g. `https://cellajs.com`. */
  siteUrl: string;
}

/** A docs page as read from the content folder. */
export interface LlmsPage {
  /** Path under the content root, e.g. `sync-engine/client.mdx`. */
  relative: string;
  frontmatter: unknown;
  /** The page's own body: no frontmatter, MDX module lines or bare component tags. */
  body: string;
  /** The repo docs the page renders as its body. */
  imported: { file: string; source: string }[];
}

interface PageMeta {
  title: string;
  description?: string;
  order?: number;
  hidden: boolean;
}
interface Entry {
  slug: string;
  parent: string | null;
  meta: PageMeta;
  page: LlmsPage;
}

const relativeLinkPattern = /\[([^[\]]*)\]\((\.{1,2}\/[^)\s]+)\)/g;
const pageLinkPattern = /\]\((\/docs\/page\/[^)#\s]+)(#[^)\s]*)?\)/g;

/** Builds `llms.txt` (llmstxt.org) and a Markdown copy of every docs page except drafts, keyed by file name. */
export function llmsFiles(pages: LlmsPage[], options: LlmsOptions): Map<string, string> {
  const site = options.siteUrl.replace(/\/+$/, '');
  const markdownUrl = (route: string) => `${site}${route}.md`;

  // Same slugs as `pathToSlug` in modules/page/docs-pages.ts.
  const slugOf = (page: LlmsPage) => page.relative.replace(/\.mdx?$/, '').replace(/(^|\/)index$/, '');
  const slugs = new Set(pages.map(slugOf));
  const entries: Entry[] = [];
  for (const page of pages) {
    const slug = slugOf(page);
    const frontmatter: Record<string, unknown> = isRecord(page.frontmatter) ? page.frontmatter : {};
    const { title, description, order } = frontmatter;
    if (!slug || typeof title !== 'string' || !title || frontmatter.draft) continue;
    const dir = slug.includes('/') ? slug.slice(0, slug.lastIndexOf('/')) : null;
    const meta: PageMeta = {
      title,
      description: typeof description === 'string' ? description : undefined,
      order: typeof order === 'number' ? order : undefined,
      hidden: !!frontmatter.hidden,
    };
    entries.push({ slug, parent: dir && slugs.has(dir) ? dir : null, meta, page });
  }

  const files = new Map<string, string>();
  for (const { slug, meta, page } of entries) {
    // Repo docs link each other relatively: point those links at the Markdown copies or at GitHub.
    const imported = page.imported.map(({ file, source }) =>
      source.replace(relativeLinkPattern, (match, text: string, url: string) => {
        const link = relativeRepoLink(options, path.dirname(file), url, markdownUrl);
        if (link) return `[${text}](${link})`;
        return options.repoUrl ? match : text;
      }),
    );
    // Content pages link other pages by route: point those at the Markdown copies too.
    const own = page.body.replace(pageLinkPattern, (_match, route: string, hash = '') => `](${markdownUrl(route)}${hash})`);
    const body = [own, ...imported]
      .map((part) => part.trim())
      .filter(Boolean)
      .join('\n\n');
    files.set(`docs/page/${slug}.md`, `${body.startsWith('# ') ? body : `# ${meta.title}\n\n${body}`}\n`);
  }

  const bySlug = new Map(entries.map((entry) => [entry.slug, entry]));
  const children = new Map<string | null, Entry[]>();
  for (const entry of entries) children.set(entry.parent, [...(children.get(entry.parent) ?? []), entry]);
  for (const list of children.values()) list.sort((a, b) => (a.meta.order ?? 0) - (b.meta.order ?? 0) || a.meta.title.localeCompare(b.meta.title));

  // `tree` reaches an entry only through its parent's entry: a parent that is no entry never comes up.
  const isHidden = (entry: Entry | undefined): boolean => !!entry && (entry.meta.hidden || (!!entry.parent && isHidden(bySlug.get(entry.parent))));
  const tree = (entry: Entry): Entry[] => [entry, ...(children.get(entry.slug) ?? []).flatMap(tree)];
  const line = ({ slug, meta }: Entry) => `- [${meta.title}](${markdownUrl(`/docs/page/${slug}`)})${meta.description ? `: ${meta.description}` : ''}`;
  const list = (heading: string, items: Entry[]) => (items.length ? [`## ${heading}`, ...items.map(line)].join('\n') : '');

  const top = (children.get(null) ?? []).filter((entry) => !isHidden(entry));
  const sections = [
    list(
      'Docs',
      top.filter((entry) => !children.has(entry.slug)),
    ),
    ...top
      .filter((entry) => children.has(entry.slug))
      .map((entry) =>
        list(
          entry.meta.title,
          tree(entry).filter((item) => !isHidden(item)),
        ),
      ),
    // sdk-static.ts serves the spec at this path.
    `## API\n- [OpenAPI](${site}/static/openapi.json): The REST API as an OpenAPI document.`,
    list('Optional', (children.get(null) ?? []).flatMap(tree).filter(isHidden)),
  ];
  files.set('llms.txt', `${[`# ${options.name}`, `> ${options.description}`, ...sections.filter(Boolean)].join('\n\n')}\n`);
  return files;
}
