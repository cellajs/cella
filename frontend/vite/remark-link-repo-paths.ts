import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

export interface RepoLinkOptions {
  /** Absolute path of the repo root. */
  repoRoot: string;
  /** Repo URL; empty renders repo paths without a link. */
  repoUrl: string;
  /** Branch the blob URLs point at. */
  branch?: string;
  /** Docs site route per repo-relative document path. */
  docRoutes?: Readonly<Record<string, string>>;
}

/**
 * Maps a repo doc's relative link to the target's docs route, else to its GitHub blob URL.
 * @returns null when the target is outside the repo or missing, or has no docs route and no repo URL.
 */
export function relativeRepoLink(
  { repoRoot, repoUrl, branch = 'main', docRoutes = {} }: RepoLinkOptions,
  docDir: string,
  url: string,
  routeUrl = (route: string) => route,
): string | null {
  const [target, hash] = url.split('#');
  const abs = path.resolve(docDir, target);
  const rel = path.relative(repoRoot, abs).replaceAll(path.sep, '/');
  if (rel.startsWith('..') || !existsSync(abs)) return null;
  const suffix = hash ? `#${hash}` : '';
  const docsRoute = docRoutes[rel];
  if (docsRoute) return `${routeUrl(docsRoute)}${suffix}`;
  if (!repoUrl) return null;
  return `${repoUrl.replace(/\/+$/, '')}/blob/${branch}/${rel}${suffix}`;
}

type MdNode = { type: string; value?: string; url?: string; children?: MdNode[] };

// `dir/file.ext` with a known source extension, optionally `:12` or `:12-20`.
const PATH_RE = /^([\w.][\w./-]*\.(?:tsx?|jsx?|mjs|cjs|json|ya?ml|css|md|sh|toml))(?::(\d+)(?:-(\d+))?)?$/;
// The trailing slash in `dir/` marks an explicit directory reference.
const DIR_RE = /^([\w.][\w./-]*)\/$/;

/** Links existing repo paths in inline code and rewrites relative links in imported repo docs. */
export function remarkLinkRepoPaths(options: RepoLinkOptions) {
  const { repoRoot, repoUrl, branch = 'main' } = options;
  const root = repoUrl.replace(/\/+$/, '');
  const base = `${root}/blob/${branch}/`;

  // Stay inside the repo; reject traversal/absolute paths before touching the fs.
  const escapesRepo = (p: string) => p.startsWith('/') || p.split('/').includes('..');

  const linkFor = (value: string): string | null => {
    if (!root) return null;
    const match = PATH_RE.exec(value);
    if (match) {
      const [, filePath, startLine, endLine] = match;
      if (escapesRepo(filePath) || !existsSync(path.join(repoRoot, filePath))) return null;
      const hash = startLine ? `#L${startLine}${endLine ? `-L${endLine}` : ''}` : '';
      return `${base}${filePath}${hash}`;
    }
    const dir = DIR_RE.exec(value)?.[1];
    if (dir && !escapesRepo(dir) && statSync(path.join(repoRoot, dir), { throwIfNoEntry: false })?.isDirectory()) {
      return `${root}/tree/${branch}/${dir}`;
    }
    return null;
  };

  return (tree: MdNode, file?: { path?: string }) => {
    // A repo doc's relative links would render as broken SPA routes; a page under the content root keeps its links.
    const docDir = file?.path && !file.path.includes('/src/content/docs/') ? path.dirname(file.path) : null;

    const walk = (node: MdNode, insideLink: boolean) => {
      const children = node.children;
      if (!children) return;
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (docDir && child.type === 'link' && child.url?.startsWith('.')) {
          const url = relativeRepoLink(options, docDir, child.url);
          if (url) {
            child.url = url;
          } else if (!root) {
            // No repo to point at: only the link's text stays.
            children.splice(i, 1, ...(child.children ?? []));
            i--;
            continue;
          }
        }
        if (!insideLink && child.type === 'inlineCode' && typeof child.value === 'string') {
          const url = linkFor(child.value);
          if (url) {
            children[i] = { type: 'link', url, children: [child] };
            continue;
          }
        }
        walk(child, insideLink || child.type === 'link');
      }
    };
    walk(tree, false);
  };
}

/** Drops a repo doc's leading h1: the docs page already renders the frontmatter title as h1. */
export function remarkStripRepoDocH1() {
  return (tree: { children: { type: string; depth?: number }[] }, file: { path?: string }) => {
    if (!file.path || file.path.includes('/src/content/docs/')) return;
    const index = tree.children.findIndex((node) => node.type === 'heading');
    if (index !== -1 && tree.children[index].depth === 1) tree.children.splice(index, 1);
  };
}
