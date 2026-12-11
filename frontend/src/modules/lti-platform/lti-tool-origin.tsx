// review status:unreviewed

import { useTranslation } from 'react-i18next';
import { DateTooltip } from '~/modules/common/date-tooltip';
import { clockTime } from '~/utils/date-short';

interface LtiToolOriginProps {
  createdAt: string;
  /** Left out where the line beside it names them already. */
  launchOrigins?: string[];
}

/** Launch hosts and the moment of adding, which tell apart two LTI tools of the same name. */
export function LtiToolOrigin({ createdAt, launchOrigins }: LtiToolOriginProps) {
  const { t, i18n } = useTranslation();
  const added = new Date(createdAt);
  // A date with its year, never "Today": the moment reads inside the line
  const date = `${added.toLocaleDateString(i18n.language, { day: 'numeric', month: 'short', year: 'numeric' })}, ${clockTime(added)}`;
  const hosts = launchOrigins?.map((origin) => new URL(origin).host).join(', ');
  return (
    <span className="text-muted-foreground min-w-0 truncate text-xs font-normal">
      {hosts && `${hosts} · `}
      <DateTooltip date={createdAt}>
        <span>{t('c:added_on', { date })}</span>
      </DateTooltip>
    </span>
  );
}
