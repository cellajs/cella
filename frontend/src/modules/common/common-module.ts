// review:unreviewed

import { defineFrontendModule } from '~/lib/module';
import '~/modules/common/alerter/alert-store';
import '~/modules/common/board/board-store';
import '~/modules/common/form/unsaved-store';
import '~/modules/common/last-shape-store';

defineFrontendModule({
  name: 'common',
  maintainer: 'cella',
  packages: ['frontend'],
  description:
    'What two modules or more share and what knows the app: shared components, overlay hosts, the grid, table, search and form kits, and the editor stack.',
});
