import { appConfig, type ProductEntityType } from 'shared';
import type { Env, OrgContext } from '#/core/context';
import type { StxBase } from '#/schemas';

/** The organization context of the editor credited with the write, built like the guards build a request's. */
export type YjsMaterializerContext = { var: OrgContext['var'] & Pick<Env['Variables'], 'user'> };

/** The entity's update op, called inside `yjsMaterializeWindow`, which marks the row's write as the relay's. */
export type YjsMaterializer = (ctx: YjsMaterializerContext, id: string, input: { ops: { description: string }; stx: StxBase }) => Promise<unknown>;

const materializers = new Map<ProductEntityType, YjsMaterializer>();

/** Makes `entityType`'s description collaborative: the relay saves each merged document through `materializer`. */
export function registerYjsMaterializer(entityType: ProductEntityType, materializer: YjsMaterializer): void {
  materializers.set(entityType, materializer);
}

/** Undefined for a type without a materializer, which holds no collaborative documents. */
export function getYjsMaterializer(entityType: ProductEntityType): YjsMaterializer | undefined {
  return materializers.get(entityType);
}

/** Warns when Yjs is on but no module registers a materializer: every materialize call would be refused. */
export function warnWhenNoYjsMaterializer(): void {
  if (appConfig.services.yjs.enabled && materializers.size === 0) {
    console.warn(
      '[yjs] services.yjs.enabled is true but no backend module calls registerYjsMaterializer: collaborative descriptions will not be materialized',
    );
  }
}
