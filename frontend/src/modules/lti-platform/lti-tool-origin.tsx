// review:unreviewed

import { useTranslation } from 'react-i18next';
import { DateTooltip } from '~/modules/common/date-tooltip';
import { dateStamp } from '~/utils/format-date';

interface LtiToolOriginProps {
  createdAt: string;
  /** Left out where the line beside it states them already. */
  launchOrigins?: string[];
}

/** Launch hosts and the moment of adding, which tell apart two LTI tools of the same name. */
export function LtiToolOrigin({ createdAt, launchOrigins }: LtiToolOriginProps) {
  const { t } = useTranslation();
  const hosts = launchOrigins?.map((origin) => new URL(origin).host).join(', ');
  return (
    <span className="text-muted-foreground min-w-0 truncate text-xs font-normal">
      {hosts && `${hosts} · `}
      <DateTooltip date={createdAt}>
        <span>{t('c:added_on', { date: dateStamp(createdAt) })}</span>
      </DateTooltip>
    </span>
  );
}
