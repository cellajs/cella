// review:unreviewed

import type { TOptions } from 'i18next';
import { MessageCircleQuestionMarkIcon, RefreshCwIcon, ServerCrashIcon, TriangleAlertIcon, WifiOffIcon } from 'lucide-react';
import { type ReactNode, useRef } from 'react';
import type { FallbackProps } from 'react-error-boundary';
import { useTranslation } from 'react-i18next';
import { ApiError, isNetworkError } from '~/lib/api';
import { getErrorInfo } from '~/lib/get-error-info';
import type { TKey } from '~/lib/i18n-locales';
import { askForHelp } from '~/modules/common/chat-support/ask-for-help';
import type { IconComponent } from '~/modules/common/icons/types';
import { ApiErrorDescription } from '~/modules/common/toaster/api-error-description';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface PlaceholderFrameProps {
  icon?: IconComponent;
  size?: 'default' | 'sm';
  className?: string;
  children?: ReactNode;
}

interface ContentPlaceholderProps extends PlaceholderFrameProps {
  title: TKey;
  titleOptions?: TOptions & { returnObjects?: false };
  description?: TKey;
}

interface ErrorPlaceholderProps extends Omit<PlaceholderFrameProps, 'icon' | 'children'> {
  error: Error;
  /** Reads again: the view passes its query's `refetch`. */
  onRetry?: () => void;
  /** For a page without overlay hosts, such as the share page: the contact form has nowhere to open. */
  hideContact?: boolean;
}

export function ContentPlaceholder({ title, titleOptions, description, ...frame }: ContentPlaceholderProps) {
  const { t } = useTranslation();

  return <PlaceholderFrame {...frame} title={t(title, titleOptions)} description={description && t(description)} />;
}

/** A fetch that failed where its content would show: the error's own title and text say why. */
export function ErrorPlaceholder({ error, onRetry, hideContact, ...frame }: ErrorPlaceholderProps) {
  const { t } = useTranslation();
  const contactButtonRef = useRef<HTMLButtonElement>(null);
  const { title, message } = getErrorInfo({ error });
  const apiError = error instanceof ApiError ? error : undefined;
  // A server error keeps the request id the toast showed, for the user to quote to support
  const report = apiError?.severity === 'error' ? apiError : undefined;
  const offersContact = report && !hideContact;
  const icon = isNetworkError(error) ? WifiOffIcon : apiError && apiError.status < 500 ? TriangleAlertIcon : ServerCrashIcon;

  return (
    <PlaceholderFrame
      {...frame}
      icon={icon}
      title={title}
      description={(message || report) && <ApiErrorDescription message={message} report={report} />}
    >
      {(onRetry || offersContact) && (
        <div className="flex flex-wrap justify-center gap-2">
          {onRetry && (
            <Button variant="secondary" size="sm" onClick={onRetry}>
              <RefreshCwIcon />
              {t('c:try_again')}
            </Button>
          )}
          {offersContact && (
            <Button ref={contactButtonRef} variant="secondary" size="sm" onClick={() => askForHelp(contactButtonRef)}>
              <MessageCircleQuestionMarkIcon />
              {t('c:contact_support')}
            </Button>
          )}
        </div>
      )}
    </PlaceholderFrame>
  );
}

/** An error boundary's fallback for suspense reads: a value that is not an `Error` counts as no error, as in `ErrorNotice`. */
export const errorPlaceholderFallback = ({ error }: FallbackProps) => error instanceof Error && <ErrorPlaceholder error={error} size="sm" />;

function PlaceholderFrame({
  title,
  description,
  icon: Icon,
  size = 'default',
  className,
  children,
}: PlaceholderFrameProps & { title: string; description?: ReactNode }) {
  return (
    <div
      data-size={size}
      className={cn('group/placeholder relative flex size-full flex-col items-center justify-center p-8 text-center data-[size=sm]:p-4', className)}
    >
      {Icon && <Icon strokeWidth={size === 'sm' ? 1 : 0.7} className="size-20 opacity-50 group-data-[size=sm]/placeholder:size-10" />}
      <p className="text-muted-foreground mt-4 text-sm group-data-[size=sm]/placeholder:mt-2">{title}</p>
      {description && <div className="text-muted-foreground mt-1 text-sm">{description}</div>}
      {children && <div className="mt-8 group-data-[size=sm]/placeholder:mt-4">{children}</div>}
    </div>
  );
}
