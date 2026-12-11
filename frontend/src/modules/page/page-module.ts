// review status:unreviewed

import { defineFrontendModule } from '~/lib/module';

defineFrontendModule({
  name: 'page',
  maintainer: 'cella',
  packages: ['frontend'],
  description: 'Renders an MDX content page: its view, table of contents and MDX components, which the docs pages use.',
});
