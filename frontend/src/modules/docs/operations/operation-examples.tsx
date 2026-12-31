// review:unreviewed

import { useSuspenseQuery } from '@tanstack/react-query';
import i18n from 'i18next';
import { useTranslation } from 'react-i18next';
import type { GenOperationSummary } from 'sdk/docs-types';
import { openDocsSheet } from '~/modules/docs/open-docs-sheet';
import { ResponsesAccordion } from '~/modules/docs/operations/operation-responses';
import { tagDetailsQueryOptions } from '~/modules/docs/query';

export const examplesSheetIdPrefix = 'examples-';

export const openExamplesSheet = (operation: GenOperationSummary, trigger: HTMLButtonElement | HTMLAnchorElement) =>
  openDocsSheet({
    id: `${examplesSheetIdPrefix}${operation.id}`,
    title: i18n.t('c:docs.success_response'),
    trigger,
    content: <OperationExamples operationId={operation.id} tagName={operation.tags[0]} />,
  });

/** Suspends; `openExamplesSheet` gives it the Suspense boundary. */
export function OperationExamples({ operationId, tagName }: { operationId: string; tagName: string }) {
  const { t } = useTranslation();
  const { data: tagDetails } = useSuspenseQuery(tagDetailsQueryOptions(tagName));

  const detail = tagDetails.find((entry) => entry.operationId === operationId);
  // The sheet is titled "Success response": error examples stay on the operation page.
  const examples = (detail?.responses ?? []).filter((response) => response.status >= 200 && response.status < 300 && response.example !== undefined);

  if (examples.length === 0) return <div className="text-muted-foreground py-2 text-sm">{t('c:docs.no_examples_defined')}</div>;
  return <ResponsesAccordion view="example" responses={examples} operationId={operationId} />;
}
