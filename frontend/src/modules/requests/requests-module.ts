import { defineFrontendModule } from '~/lib/module';

defineFrontendModule({
  name: 'requests',
  owner: 'cella',
  packages: ['frontend', 'backend'],
  description: 'UI for handling incoming requests such as contact form submissions and waitlist entries.',
});
