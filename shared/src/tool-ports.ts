// review status:unreviewed

import { appConfig } from './config-builder/app-config.ts';

/** Vite dev server port: the frontend URL's port, or the configured one when the URL has none (tunnel mode). */
export const frontendDevPort = (): number => Number(new URL(appConfig.frontendUrl).port) || appConfig.services.frontend.port;

/** Storybook follows the frontend port, far enough above the service block of any app number. */
export const storybookPort = (): number => frontendDevPort() + 3006;

/** A thousand above Storybook: no app number or port offset brings either port into a service block. */
export const drizzleStudioPort = (): number => frontendDevPort() + 4006;
