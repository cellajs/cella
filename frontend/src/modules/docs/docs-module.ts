// review status:unreviewed

import { defineFrontendModule } from '~/lib/module';

defineFrontendModule({
  name: 'docs',
  maintainer: 'cella',
  packages: ['frontend'],
  description: 'Public documentation UI: MDX pages plus the generated API reference.',
});
