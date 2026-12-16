// review:reviewed by:flipvanhaaren (2026-12-16, c5823911)

import type { ModuleConfig } from 'shared/module-registry';
import type { StreamSignalType } from 'shared/sync/stream-signal-types';
import { type ChannelModuleConfig, type ProductModuleConfig, registerEntityModule } from '~/lib/entity-modules';
import { registerTools, type Tool } from '~/lib/placements';
import { registerSignalHandlers, type StreamSignalHandler } from '~/query/sync/stream-signals';

interface FrontendModule extends Omit<ModuleConfig, 'hidden'> {
  tools?: Tool[];
  channel?: ChannelModuleConfig;
  product?: ProductModuleConfig;
  signals?: { [T in StreamSignalType]?: StreamSignalHandler };
}

export function defineFrontendModule(module: FrontendModule): void {
  registerTools(module.tools ?? []);
  registerEntityModule(module);
  registerSignalHandlers(module.signals ?? {});
}
