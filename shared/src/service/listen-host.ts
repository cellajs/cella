// review status:unreviewed

import { appConfig } from '../config-builder/app-config.ts';

/** A local stack listens on loopback and answers no other machine; a deployed stack listens on every interface. */
export const listenHost = (): string => (appConfig.isDeployed ? '0.0.0.0' : '127.0.0.1');
