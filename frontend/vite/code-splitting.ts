// review:reviewed by:flipvanhaaren (2026-12-14, 1c9c278b)

import type { Rolldown } from 'vite';

/** Libraries only a dynamic import reaches; a library listed here stays off the boot path. */
const featureLibraries: [chunk: string, packages: RegExp][] = [
  ['editor', /^(@blocknote|@tiptap|@handlewithcare|prosemirror-[\w-]+|yjs|y-protocols|y-prosemirror|lib0)/],
  ['pdf', /^(pdfjs-dist|react-pdf)$/],
  ['media', /^(media-chrome|player\.style)$/],
  ['gleap', /^gleap$/],
  ['react-scan', /^react-scan$/],
  ['maps', /^maplibre-gl$/],
  ['uppy', /^(@uppy|@transloadit)/],
];

/** App modules only a dynamic import reaches, by lazy chunk: the first match wins, and `null` leaves the split to Rolldown. */
const onDemandModules: [chunk: string | null, path: RegExp][] = [
  ['attachment-render', /[\\/]src[\\/]modules[\\/]attachment[\\/]render[\\/]/],
  // Apart from the uploader UI, which imports the editor statically.
  ['upload-service', /[\\/]src[\\/]modules[\\/]attachment[\\/]offline[\\/]upload-service/],
  ['uploader', /[\\/]src[\\/]modules[\\/]common[\\/]uploader[\\/]/],
  ['gleap-support', /[\\/]src[\\/]modules[\\/]common[\\/]chat-support[\\/]gleap-support/],
  ['contact-map', /[\\/]src[\\/]modules[\\/]common[\\/]contact-form[\\/]contact-form-map/],
  ['unsaved-edits', /[\\/]src[\\/]modules[\\/]auth[\\/]unsaved-edits-dialog/],
  // A module's `on-demand/` folder forms one lazy chunk per dynamic import.
  [null, /[\\/]src[\\/]modules[\\/][\w-]+[\\/]on-demand[\\/]/],
  ['editor-app', /[\\/]src[\\/]modules[\\/]common[\\/]((blocknote|description|yjs)[\\/]|form-fields[\\/]blocknote)/],
];

/** Modules under `yjs/` and `description/` that boot-time code reads; each loads Yjs or BlockNote only on demand. */
const bootYjsModules = /[\\/]common[\\/](description[\\/]description-columns|yjs[\\/](boot|stored-docs|tab-channel|storage-warning))\./;

/** Docs modules boot-time code reads; the rest stay out of `m-docs`, keeping shiki and orama off the boot path. */
const bootDocsModules = /[\\/]src[\\/]modules[\\/]docs[\\/](docs-module|query|search-params-schemas)\./;

/** Shared modules that import the editor libraries: in the `shared-config` boot chunk they would load the editor at boot. */
const editorSharedModules = /[\\/]shared[\\/]src[\\/]documents[\\/](yjs-seed|blocknote-server-schema|blocknote-schema-configs)\./;

const isOnDemand = (id: string) => onDemandModules.some(([, path]) => path.test(id));

const packageOf = (id: string) => {
  if (!id.includes('node_modules')) return undefined;
  const tail = id.split(/node_modules[\\/]/).pop() ?? '';
  return tail.match(/^((?:@[^\\/]+[\\/])?[^\\/]+)/)?.[1]?.replace(/\\/g, '/');
};

/**
 * Rolldown's chunk groups, in order: a group also captures its matches' dependencies before any later group can.
 * The service worker's `globIgnores` in `vite.config.ts` names the `gleap`, `maps` and `grammars` chunks.
 */
export const codeSplitting = {
  groups: [
    // One chunk per grammar, dependencies excluded: a code block loads only its own language.
    {
      name: (id: string) => {
        const m = id.match(/node_modules[\\/]@shikijs[\\/]langs-precompiled[\\/]dist[\\/]([\w.+-]+?)\.m?js$/);
        if (!m || m[1] === 'index') return null;
        return `grammars-${m[1].replace(/[^\w-]/g, '-')}`;
      },
      includeDependenciesRecursively: false,
    },
    // All lucide icon modules in one chunk, which saves a request per icon.
    { name: 'icons', test: /node_modules[\\/]lucide-react[\\/]/ },
    // Base UI and the Floating UI parts it uses; BlockNote's `@floating-ui/react` gets a lazy chunk of its own.
    { name: 'base-ui', test: /node_modules[\\/](@base-ui[\\/]|@floating-ui[\\/](core|dom|react-dom|utils)[\\/])/ },
    { name: 'tanstack', test: /node_modules[\\/]@tanstack[\\/]/ },
    { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
    // `lib/zod-config.ts` joins this chunk to run its `jitless` call before any chunk builds a schema.
    { name: 'zod', test: /node_modules[\\/]zod[\\/]|src[\\/]lib[\\/]zod-config\.ts$/ },
    { name: 'motion', test: /node_modules[\\/](motion|framer-motion|motion-dom|motion-utils)[\\/]/ },
    { name: 'forms', test: /node_modules[\\/](react-hook-form|@hookform)[\\/]/ },
    // Tracing initialises during boot, so it is on the boot path by design.
    { name: 'otel', test: /node_modules[\\/]@opentelemetry[\\/]/ },
    // The monitoring SDK starts first at boot.
    { name: 'monitoring', test: /node_modules[\\/]@sentry[\\/]/ },
    // Tiny libraries already on the boot path: one chunk costs no laziness and saves a request per library.
    {
      name: 'vendor',
      test: /node_modules[\\/](zustand|clsx|cnfast|nanoid|uuidv7|qrcode\.react|class-variance-authority|embla-carousel[\w-]*|@atlaskit[\\/]pragmatic-drag-and-drop[\w-]*|@simplewebauthn[\\/]browser|@mdx-js[\\/]react|use-sync-external-store|react-error-boundary|slugify|react-i18next|i18next[\w-]*|@babel[\\/]runtime)[\\/]/,
    },
    // Every other package but a feature library gets a `v-<package>` chunk: in a feature chunk it would load that feature at boot.
    {
      name: (id: string) => {
        const pkg = packageOf(id);
        if (pkg === undefined || featureLibraries.some(([, packages]) => packages.test(pkg))) return null;
        return `v-${pkg.replace(/[^\w-]/g, '-')}`;
      },
    },
    // Feature libraries follow the package groups, which have claimed every package they share with boot-time code.
    ...featureLibraries.map(([name, packages]) => ({
      name,
      test: (id: string) => {
        const pkg = packageOf(id);
        return pkg !== undefined && packages.test(pkg);
      },
    })),

    // App sources by folder: boot-path chunks first, on-demand chunks last.
    { name: 'shared-config', test: (id: string) => /[\\/]shared[\\/]/.test(id) && !editorSharedModules.test(id) },
    { name: 'sdk-gen', test: /[\\/]sdk[\\/]gen[\\/]/ },
    // `shared/` is excluded: its paths match this shape too.
    {
      name: 'app-core',
      test: (id: string) =>
        (/[\\/]src[\\/](hooks|utils|lib|query)[\\/]|[\\/]src[\\/]modules[\\/]ui[\\/]/.test(id) || bootYjsModules.test(id)) &&
        !/[\\/]shared[\\/]/.test(id),
    },
    {
      // Attachment modules boot-time code reads; `upload-service` stays out: it imports @uppy/core.
      name: 'attachment-core',
      test: (id: string) =>
        /[\\/]src[\\/]modules[\\/]attachment[\\/](query|search-params-schemas)/.test(id) ||
        (/[\\/]src[\\/]modules[\\/]attachment[\\/]offline[\\/]/.test(id) && !isOnDemand(id)) ||
        /[\\/]src[\\/]modules[\\/]attachment[\\/]helpers[\\/]persist-attachments/.test(id),
    },
    // The on-demand wrappers stay out: their feature libraries would follow them into this boot chunk.
    { name: 'common', test: (id: string) => /[\\/]src[\\/]modules[\\/]common[\\/]/.test(id) && !isOnDemand(id) },
    // Route shims are thin glue; route components stay in their module chunks.
    { name: 'routes', test: /[\\/]src[\\/]routes[\\/]/ },
    // One `m-<module>` chunk per remaining module folder; every such chunk is on the boot path.
    {
      name: (id: string) => {
        if (isOnDemand(id)) return null;
        const m = id.match(/[\\/]src[\\/]modules[\\/]([\w-]+)[\\/]/);
        if (m?.[1] === 'docs' && !bootDocsModules.test(id)) return null;
        return m ? `m-${m[1]}` : null;
      },
    },
    // Precedes the on-demand group, keeping the sign-out check's helpers out of `editor-app`; they import Yjs and load `editor`.
    {
      name: 'yjs-app',
      test: /[\\/]common[\\/]yjs[\\/](ydoc-label|connection|connection-state|connection-document|document-hold|socket-transport|http-transport|store-writer|use-yjs-connection|query|parked-edits)\./,
    },
    // Precedes the on-demand group: the upload service reads these helpers and must not load the editor.
    { name: 'uploader-core', test: /[\\/]common[\\/]uploader[\\/](types|helpers[\\/]fresh-assembly-options)\./ },
    // Claimed last: these modules import the UI primitives, the query layer and the attachment helpers.
    { name: (id: string) => onDemandModules.find(([, path]) => path.test(id))?.[0] ?? null },
  ],
} satisfies Rolldown.CodeSplittingOptions;
