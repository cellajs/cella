// review:unreviewed

import { QueryErrorResetBoundary } from '@tanstack/react-query';
import { type ReactNode, startTransition } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { ErrorPlaceholder } from '~/modules/common/content-placeholder';
import { cn } from '~/utils/cn';

interface ReadBoundaryProps {
  /** Puts the error in the frame of the part that failed. */
  renderFrame?: (error: ReactNode) => ReactNode;
  children: ReactNode;
}

/**
 * Around suspense reads that can fail alone: the error stands in their place, with a retry. The `Suspense` goes outside it:
 * the error then stays up while the reads run again.
 */
export function ReadBoundary({ renderFrame, children }: ReadBoundaryProps) {
  return (
    <QueryErrorResetBoundary>
      {({ reset }) => (
        <ErrorBoundary
          onReset={reset}
          fallbackRender={({ error, resetErrorBoundary }) => {
            const placeholder = error instanceof Error && (
              <ErrorPlaceholder error={error} size="sm" onRetry={() => startTransition(resetErrorBoundary)} />
            );
            return renderFrame ? renderFrame(placeholder) : placeholder;
          }}
        >
          {children}
        </ErrorBoundary>
      )}
    </QueryErrorResetBoundary>
  );
}

interface DimWhileReadProps {
  /** True while the content is the last response and the next one loads. */
  reading: boolean;
  className?: string;
  children: ReactNode;
}

/** A view that reads again keeps the last response on screen: dimmed after 150 ms, which a fast response never reaches. */
export function DimWhileRead({ reading, className, children }: DimWhileReadProps) {
  return (
    <div
      aria-busy={reading || undefined}
      className={cn('flex flex-col transition-opacity', reading && 'pointer-events-none opacity-50 delay-150', className)}
    >
      {children}
    </div>
  );
}

/** @public True until a read has its first response or failure: what stands below it waits that long, and for no retry. */
export const isFirstAttempt = ({ isLoading, failureCount }: { isLoading: boolean; failureCount: number }) => isLoading && failureCount === 0;
