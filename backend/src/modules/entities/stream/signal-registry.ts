// review:unreviewed

import { onBackendModuleRegister } from '#/lib/module';
import type { Audience } from '#/modules/entities/stream/audiences';

/** Audience kinds and declaring module per signal type; `onBackendModuleRegister` replays modules registered earlier. */
const declared = new Map<string, { module: string; audiences: Set<Audience['kind']> }>();

onBackendModuleRegister((module) => {
  for (const { type, audiences } of module.signals ?? []) {
    const earlier = declared.get(type);
    if (earlier) throw new Error(`Module '${module.name}' declares signal '${type}', which module '${earlier.module}' declares`);
    declared.set(type, { module: module.name, audiences: new Set(audiences) });
  }
});

/** Whether a module declared `type` for this kind of audience. */
export function isDeclaredSignal(type: string, audience: Audience['kind']): boolean {
  return declared.get(type)?.audiences.has(audience) ?? false;
}
