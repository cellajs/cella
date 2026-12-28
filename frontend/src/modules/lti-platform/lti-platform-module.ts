// review:unreviewed

import { defineFrontendModule } from '~/lib/module';
import '~/modules/lti-platform/lti-frame-store';

defineFrontendModule({
  name: 'lti-platform',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description:
    "The app as an LTI platform: an organization admin adds and approves LTI tools in the Integrations card of settings and sees where each has tabs, a channel's Tabs card places, removes and orders their tabs with its own, its tab bar adds one, and each tab opens its LTI tool in a launch frame that responds to the LTI tool's platform storage messages.",
});
