import { Link } from '@tanstack/react-router';
import { BuildingIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ListMyMembershipsResponse } from 'sdk';
import { Alert, AlertAction, AlertDescription } from '~/modules/ui/alert';
import { Button } from '~/modules/ui/button';

/** A line for each organization whose tenant wants this sign-in to go through its institution, with the way in. */
export function SignInRefusedAlerts({ refusedTenants }: { refusedTenants: ListMyMembershipsResponse['refusedTenants'] }) {
  const { t } = useTranslation();

  return refusedTenants.map(({ organizationId, connectionId }) => (
    <div key={organizationId} className="px-3 pt-2">
      <Alert variant="info">
        <BuildingIcon />
        <AlertDescription>{t('error:sso_required.text')}</AlertDescription>
        <AlertAction>
          <Button variant="secondary" size="xs" render={<Link to="/auth/sso/$connectionId" params={{ connectionId }} />}>
            {t('c:sign_in_with_your_institution')}
          </Button>
        </AlertAction>
      </Alert>
    </div>
  ));
}
