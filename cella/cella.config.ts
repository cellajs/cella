import { defineConfig } from '@cellajs/cli/config';

/**
 * Cella CLI config: run with `pnpm cella` to interact with cella upstream or forks.
 */
export default defineConfig({
  upstreamUrl: 'https://github.com/cellajs/cella.git',
  upstreamBranch: 'main',
  // upstreamTrack: 'release',
  packageJsonKeys: ['dependencies', 'devDependencies', 'scripts', 'overrides', 'exports', 'engines', 'packageManager'],
  fileLinkMode: 'file',

  // Top-down interaction with forks.
  forks: [
    { name: 'raak', localPath: '../raak', remoteUrl: 'git@github.com:cellajs/raak.git', pullBranch: 'main' },
    { name: 'projectcampus', localPath: '../projectcampus', remoteUrl: 'git@github.com:cellajs/projectcampus.git', pullBranch: 'main' },
    { name: 'allok', localPath: '../allok', remoteUrl: 'git@github.com:cellajs/allok.git', pullBranch: 'main' },
  ],

  // Paths the app owns whole: never merged, whether existing or new.
  // Three kinds of path need no entry. A file with `.app.` in its name is pinned: the template ships a stub, the app
  // fills it. Generated output (a `gen` folder, a `.gen.` name) and a module with `owner: 'app'`, with its static
  // assets, are ignored. The CLI manages package.jsons, the lockfile and this file.
  ignored: [
    // The repository's own docs and release files
    'README.md',
    '.github/release-please-manifest.json',
    '.github/release-please-config.json',
    '.github/SECURITY.md',
    // Config, migrations and the deployment's values
    'shared/config',
    'backend/drizzle',
    'cella/infra/Pulumi.production.yaml',
    'cella/infra/environments',
    // Brand
    'frontend/public/favicon.ico',
    'frontend/public/favicon.svg',
    'frontend/public/thumbnail.jpg',
    'frontend/public/static/common/icons',
    'frontend/public/static/common/logo',
    'frontend/src/modules/common/logo-art.tsx',
    'frontend/src/modules/common/morph-animation',
    'frontend/src/styling/app.css',
    'frontend/src/styling/app-utilities.css',
    // Content: docs pages, the app's translations, and the routes of the app-owned marketing module
    'frontend/src/content',
    'shared/locales/en/app.json',
    'shared/locales/nl/app.json',
    'shared/locales/en/appError.json',
    'shared/locales/nl/appError.json',
    'shared/locales/en/about.json',
    'shared/locales/nl/about.json',
    'frontend/src/routes/_public/_marketing',
    'frontend/src/routes/_public/_marketing.tsx',
    // Accessibility results are about one product
    'cella/a11y-ledger.json',
    'frontend/public/static/common/accessibility-conformance-report.pdf',
  ],
  // Template files the app overrides whole: the app copy wins and upstream hunks never merge in. Each entry says why
  // and names an extension point the template lacks. Adopt upstream's changes by hand from the analyze list
  // ("protected but behind upstream").
  pinned: [],
});
