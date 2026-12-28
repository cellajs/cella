// Written by `pnpm modules:write` from the files in `backend/src/modules`: never edit it.

import type { ProductEntityType } from 'shared';
import type { ProductMockFn } from '#/mocks/product-mock-registry';
import { mockAttachment } from '#/modules/attachment/attachment-mocks';
import { mockBundle } from '#/modules/bundle/bundle-mocks';

/** The mock of each product type, `mock<Type>` in a `*-mocks.ts` file. */
export const productMocksByType = {
  attachment: mockAttachment,
  bundle: mockBundle,
} as const satisfies Record<ProductEntityType, ProductMockFn>;
