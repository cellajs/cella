// review status:unreviewed

import { Link2OffIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';

/** The same view for every share link that opens nothing, for any reason. */
export function ShareOpensNothing() {
  const { t } = useTranslation();

  return (
    <ContentPlaceholder icon={Link2OffIcon} title="c:share.opens_nothing">
      <p className="text-muted-foreground max-w-sm text-sm">{t('c:share.opens_nothing.text')}</p>
    </ContentPlaceholder>
  );
}
