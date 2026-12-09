import '#/modules.app';

import { appConfig } from 'shared';
import { describe, expect, it } from 'vitest';
import { defineBackendModule } from '#/lib/module';
import { getYjsMaterializer, type YjsMaterializer } from '#/modules/yjs/yjs-materializers';

/** Pins the registration: a product type without a materializer fails a whole session only at save time. */
describe('Yjs materializers', () => {
  // Prefer a product type without a materializer: an app may have registered one on any type.
  const unregisteredType = appConfig.productEntityTypes.find((type) => getYjsMaterializer(type) === undefined);

  it('resolves a materializer registered through defineBackendModule', () => {
    const productType = unregisteredType ?? appConfig.productEntityTypes[0];
    const materializer: YjsMaterializer = async () => undefined;
    defineBackendModule({
      name: 'yjs-materializer-test',
      maintainer: 'cella',
      description: 'Registration round-trip stub',
      packages: ['backend'],
      productEntity: productType,
      yjsMaterializer: materializer,
    });
    expect(getYjsMaterializer(productType)).toBe(materializer);
  });
});
