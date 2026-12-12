// review status:unreviewed

import { useTranslation } from 'react-i18next';
import { appConfig, isAuthMethodEnabled } from 'shared';
import { ToolCard } from '~/modules/common/tool-card';
import { LtiConnectionsList } from '~/modules/connections/lti-connections-card';
import { LtiToolsList } from '~/modules/lti-platform/lti-tools-card';
import type { EnrichedOrganization } from '~/modules/organization/types';
import { ApiKeysList } from '~/modules/service-accounts/api-keys-card';

/** Outside software that works with the organization: installed LTI tools, LTI connections and API keys, a list each. */
export function IntegrationsCard({ organization }: { organization: EnrichedOrganization }) {
  const { t } = useTranslation();

  return (
    <ToolCard label="c:integrations" description={t('c:integrations.text')}>
      <div className="flex flex-col gap-8">
        {appConfig.has.ltiPlatform && <LtiToolsList organization={organization} />}
        {isAuthMethodEnabled('lti') && <LtiConnectionsList organization={organization} />}
        <ApiKeysList organization={organization} />
      </div>
    </ToolCard>
  );
}
