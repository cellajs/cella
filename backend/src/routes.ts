// review:unreviewed

import { appConfig } from 'shared';
import '#/modules.app'; // composition root: registers every backend module, whose route mounts are applied below
import { validateMountPath } from '#/core/x-routes';
import { getBackendRoutes } from '#/lib/module';
import { baseApp } from '#/server';
import { emailPreviewHandlers } from '../emails/preview-route';

for (const route of getBackendRoutes()) {
  validateMountPath(
    route.path,
    route.app.routes.map(({ path }) => path),
  );
  baseApp.route(route.path, route.app);
}

// The email preview renders fixtures only, for local authoring and the Storybook email stories.
if (appConfig.mode !== 'production') baseApp.route('/dev/emails', emailPreviewHandlers);

export const apiApp = baseApp;
