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

  // Paths the fork fully owns: never merged, whether existing or new
  // NOTE: package.jsons, lockfile, this file, modules with `app` owner are also ignored, with their static assets
  ignored: [
    'README.md',
    'cella/infra/Pulumi.production.yaml',
    'cella/infra/environments',
    'sdk/gen',
    'shared/config',
    'backend/drizzle',
    'frontend/public/static/common',
    'frontend/src/content',
    'frontend/src/routes/routeTree.gen.ts',
    'shared/locales/resources.gen.d.ts',
    // Routes of the app-owned marketing module
    'frontend/src/routes/_public/_marketing',
    'frontend/src/routes/_public/_marketing.tsx',
    'frontend/src/modules/common/morph-animation',
    'frontend/public/favicon.ico',
    'frontend/public/favicon.svg',
    'frontend/public/thumbnail.jpg',
    'frontend/src/modules/common/logo-art.tsx',
    'frontend/src/styling/app.css',
    'frontend/src/styling/app-utilities.css',
    'frontend/src/modules/marketing/legal/legal-config.ts',
    'shared/locales/en/app.json',
    'shared/locales/nl/app.json',
    'shared/locales/en/appError.json',
    'shared/locales/nl/appError.json',
    '.github/release-please-manifest.json',
    '.github/release-please-config.json',
    '.github/SECURITY.md',
    'cella/a11y-ledger.json',
    'shared/locales/en/about.json',
    'shared/locales/nl/about.json',
  ],
  // Paths pinned to the app: the app copy always wins, upstream hunks never merge in. Adopt them by hand
  // from the analyze list ("protected but behind upstream").
  pinned: [
    'backend/src/db/channel-tables.ts',
    'backend/src/db/product-tables.ts',
    'backend/src/db/app-retention-steps.ts',
    'backend/src/db/app-secret-columns.ts',
    'backend/src/core/app-gate-exceptions.ts',
    'backend/src/modules.ts',
    'backend/src/bundle-config.ts',
    'backend/src/app-env.ts',
    'backend/src/lib/app-health.ts',
    'shared/src/config-builder/app-workers.ts',
    'backend/src/mocks/app-product-mocks.ts',
    'backend/src/modules/attachment/attachment-placement.ts',
    'backend/src/modules/notification/notification-seed-subjects.ts',
    'backend/src/modules/auth/flows/sso/role-from-claims.ts',
    'backend/src/modules/lti-platform/launch-context.ts',
    'backend/src/modules/auth/flows/lti/lti-context-channel.ts',
    'backend/src/schemas/app-schemas.ts',
    'frontend/src/query/extra-local-user-stores.ts',
    'frontend/src/routes-config.tsx',
    'frontend/src/alert-config.tsx',
    'frontend/src/entity-sync-queries.ts',
    'frontend/src/styling/gradients.css',
    'backend/bench/seeds/attachment-home.ts',
    'shared/json/text-blocks.json',
    'backend/scripts/seeds/showcase.json',
    'backend/scripts/seeds/organization.app.ts',
    'backend/scripts/seeds/notifications.app.ts',
  ],
});
