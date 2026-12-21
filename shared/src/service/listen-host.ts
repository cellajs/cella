// review:unreviewed

import { appConfig } from '../config-builder/app-config.ts';

/** Local stacks bind loopback only; deployed stacks bind all interfaces. */
export const listenHost = (): string => (appConfig.isDeployed ? '0.0.0.0' : '127.0.0.1');
