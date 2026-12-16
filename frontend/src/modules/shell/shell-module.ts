// review:unreviewed

import { defineFrontendModule } from '~/lib/module';

defineFrontendModule({
  name: 'shell',
  maintainer: 'cella',
  packages: ['frontend'],
  description:
    'What main.tsx and the layout routes mount or start: the root, the app, embed and public layouts, the app router, the reload prompt, the theme and the observers of the on-screen keyboard.',
});
