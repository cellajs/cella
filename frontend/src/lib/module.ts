// review status:unreviewed

import type { ModuleConfig } from 'shared/module-registry';
import type { StreamSignalType } from 'shared/sync/stream-signal-types';
import type { ChannelModuleConfig, ProductModuleConfig } from '~/lib/entity-modules';
import type { Tool } from '~/lib/placements';
import type { StreamSignalHandler } from '~/query/sync/stream-signals';

interface FrontendModule extends Omit<ModuleConfig, 'hidden'> {
  tools?: Tool[];
  channel?: ChannelModuleConfig;
  product?: ProductModuleConfig;
  signals?: { [T in StreamSignalType]?: StreamSignalHandler };
}

const frontendModules: FrontendModule[] = [];
const listeners: ((module: FrontendModule) => void)[] = [];

export function defineFrontendModule(module: FrontendModule): void {
  frontendModules.push(module);
  for (const listener of listeners) listener(module);
}

/** Replays modules already registered. */
export function onFrontendModuleRegister(listener: (module: FrontendModule) => void): void {
  listeners.push(listener);
  for (const module of frontendModules) listener(module);
}
