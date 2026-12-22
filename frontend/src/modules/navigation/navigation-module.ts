// review:unreviewed

import { defineFrontendModule } from '~/lib/module';
import '~/modules/navigation/navigation-store';

defineFrontendModule({
  name: 'navigation',
  maintainer: 'cella',
  packages: ['frontend'],
  description: 'Main navigation components including menus and sidebars.',
});
