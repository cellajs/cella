// review:reviewed by:flipvanhaaren (2026-12-16, fb18ff26)

import { describe, expect, it } from 'vitest';
import { getProductDeepLink } from '~/lib/entity-modules';
import { defineFrontendModule } from '~/lib/module';

describe('entity module declarations', () => {
  // Here the template's only product type hosts itself, and the host's param must come from the registry.
  it("reads a product's deep-link param back, and its host's", () => {
    defineFrontendModule({
      name: 'attachments',
      maintainer: 'cella',
      packages: ['frontend'],
      description: 'test',
      product: { entityType: 'attachment', deepLinkParam: 'attachmentDialogId', deepLinkHost: 'attachment' },
    });

    expect(getProductDeepLink('attachment')).toEqual({ param: 'attachmentDialogId', hostParam: 'attachmentDialogId' });
  });
});
