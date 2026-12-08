import { appConfig, type ProductEntityType } from 'shared';
import type { Env, OrgContext } from '#/core/context';
import { onBackendModuleRegister } from '#/lib/module';
import type { StxBase } from '#/schemas';

/** The organization context of the editor credited with the write, built like the guards build a request's. */
export type YjsMaterializerContext = { var: OrgContext['var'] & Pick<Env['Variables'], 'user'> };

/** The entity's update op, called inside `yjsMaterializeWindow`, which marks the row's write as the relay's. */
export type YjsMaterializer = (ctx: YjsMaterializerContext, id: string, input: { ops: { description: string }; stx: StxBase }) => Promise<unknown>;

const materializers = new Map<ProductEntityType, YjsMaterializer>();

onBackendModuleRegister((module) => {
  if (module.productEntity && module.yjsMaterializer) materializers.set(module.productEntity, module.yjsMaterializer);
});

/** Undefined for a type without a materializer, which holds no collaborative documents. */
export function getYjsMaterializer(entityType: ProductEntityType): YjsMaterializer | undefined {
  return materializers.get(entityType);
}

/** Warns when Yjs is on but no module declares a `yjsMaterializer`: every materialize call would be refused. */
export function warnWhenNoYjsMaterializer(): void {
  if (appConfig.services.yjs.enabled && materializers.size === 0) {
    console.warn(
      '[yjs] services.yjs.enabled is true but no backend module declares a yjsMaterializer: collaborative descriptions will not be materialized',
    );
  }
}
