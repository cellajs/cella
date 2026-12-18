// review:unreviewed

import { FlameKindlingIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { Button } from '~/modules/ui/button';

export function ReadFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <ContentPlaceholder icon={FlameKindlingIcon} title="c:error">
      <Button variant="secondary" onClick={onRetry}>
        {t('c:try_again')}
      </Button>
    </ContentPlaceholder>
  );
}
