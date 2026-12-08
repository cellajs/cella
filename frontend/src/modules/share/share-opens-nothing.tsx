import { Link2OffIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';

/** What a share link's page shows for every link that opens nothing, whatever the reason. */
export function ShareOpensNothing() {
  const { t } = useTranslation();

  return (
    <ContentPlaceholder icon={Link2OffIcon} title="c:share.opens_nothing">
      <p className="text-muted-foreground max-w-sm text-sm">{t('c:share.opens_nothing.text')}</p>
    </ContentPlaceholder>
  );
}
