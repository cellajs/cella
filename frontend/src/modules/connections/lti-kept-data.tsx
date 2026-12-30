// review:unreviewed

import { useTranslation } from 'react-i18next';
import { appConfig, type EntityRole } from 'shared';
import { ExpandableTileDetail, TileSection } from '~/modules/common/expandable-tile';
import { roleReach } from '~/modules/common/role-reach';
import { formatList } from '~/utils/format-list';

/** What the app keeps of the people a platform sends: read from `appConfig`, the same on every platform's tile. */
export function LtiKeptData() {
  const { t } = useTranslation();
  const { ltiNamedRoles, ltiImportedRoles, ltiAsksEmail, retention } = appConfig;
  const reachText = (listed: readonly EntityRole[]) =>
    t(`c:lti_kept.reach_${roleReach(listed)}`, { roles: formatList(listed.map((role) => t(`c:${role}`))) });

  return (
    <TileSection title={t('c:lti_kept')} help={t('c:lti_kept.text')}>
      <dl className="grid gap-2">
        <ExpandableTileDetail label={t('c:lti_kept.named')} wide>
          {reachText(ltiNamedRoles)}
        </ExpandableTileDetail>
        <ExpandableTileDetail label={t('c:lti_kept.imported')} wide>
          {reachText(ltiImportedRoles)}
        </ExpandableTileDetail>
        <ExpandableTileDetail label={t('c:email')} wide>
          {t(ltiAsksEmail ? 'c:lti_kept.email_stored' : 'c:lti_kept.email_none')}
        </ExpandableTileDetail>
        <ExpandableTileDetail label={t('c:removed')} wide>
          {t('c:retention.days_after_last_activity', { count: retention.inactiveLtiAccountDays })}
        </ExpandableTileDetail>
      </dl>
    </TileSection>
  );
}
