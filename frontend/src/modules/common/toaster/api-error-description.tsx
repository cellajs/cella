// review:unreviewed

import { useTranslation } from 'react-i18next';
import type { ApiError } from '~/lib/api';
import { errorReportText } from '~/lib/get-error-info';
import { CodeCopyButton } from '~/modules/common/code-copy-button';

interface ApiErrorDescriptionProps {
  message?: string;
  /** The server's message for a 5xx; only a development server sends it. */
  cause?: string;
  report?: ApiError;
}

export function ApiErrorDescription({ message, cause, report }: ApiErrorDescriptionProps) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-1">
      {message && <p>{message}</p>}
      {cause && <p className="line-clamp-3 font-mono text-xs break-words">{cause}</p>}
      {report?.instance && (
        <p className="flex items-center gap-1 text-xs">
          <span className="min-w-0">
            {t('c:request_id')}: <span className="font-mono break-all">{report.instance}</span>
          </span>
          <CodeCopyButton value={() => errorReportText(report)} variant="ghost" size="icon-micro" className="shrink-0" />
        </p>
      )}
    </div>
  );
}
