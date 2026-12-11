// review:flipvanhaaren status:reviewed (2026-12-11, 4a3a07ee)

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
    { name: 'tracy', localPath: '../tracy', remoteUrl: 'git@github.com:cellajs/tracy.git', pullBranch: 'main' },
  ],

  // Ignored paths are never merged.
  // Three kinds of path need no entry:
  // 1. A file with `.app.` in its name
  // 2. Generated output (a `gen` folder, a `.gen.` name, the images
  // 3. The CLI manages package.jsons, the lockfile and this file
  ignored: [
    'README.md',
    '.github/release-please-manifest.json',
    '.github/release-please-config.json',
    '.github/SECURITY.md',

    'cella/a11y-ledger.json',
    'cella/infra/Pulumi.production.yaml',
    'cella/infra/environments',

    'backend/drizzle',

    'frontend/public/thumbnail.jpg',
    'frontend/src/modules/common/morph-animation',
    'frontend/src/content',
    'frontend/src/routes/_public/_marketing',
    'frontend/src/routes/_public/_marketing.tsx',
    'frontend/public/static/common/accessibility-conformance-report.pdf',

    'shared/config',
    'shared/locales/en/about.json',
  ],
  // Template files where app copy wins and upstream hunks never merge in.
  pinned: [],
});
