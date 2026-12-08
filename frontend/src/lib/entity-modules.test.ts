import { describe, expect, it } from 'vitest';
import { getProductDeepLink } from '~/lib/entity-modules';
import { defineFrontendModule } from '~/lib/module';

describe('entity module declarations', () => {
  // The template's only product type hosts itself here: the host's param must come from the registry, not the hosted product.
  it("reads a product's deep-link param back, and its host's", () => {
    defineFrontendModule({
      name: 'attachments',
      owner: 'cella',
      scope: ['frontend'],
      description: 'test',
      product: { entityType: 'attachment', deepLinkParam: 'attachmentDialogId', deepLinkHost: 'attachment' },
    });

    expect(getProductDeepLink('attachment')).toEqual({ param: 'attachmentDialogId', hostParam: 'attachmentDialogId' });
  });
});
