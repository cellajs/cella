// review:unreviewed

import { useState } from 'react';
import { foldText } from 'shared/utils/text-match';
import { MatchTerms } from '~/modules/common/match-highlight/match-terms';
import { JsonViewerContext, type JsonViewerContextValue } from '~/modules/docs/json-viewer/context';
import { JsonNode } from '~/modules/docs/json-viewer/json-node';
import type { JsonViewerProps } from '~/modules/docs/json-viewer/types';

export function JsonViewer({
  value,
  defaultInspectDepth = 3,
  enableClipboard = false,
  indentWidth = 2,
  openapi,
  searchText = '',
  expandAll = false,
  searchMatchPath = null,
  showKeyQuotes = true,
}: JsonViewerProps) {
  const [targetPath, setTargetPath] = useState<string[] | null>(null);

  const schema = openapi?.mode === 'schema' ? openapi : null;

  const contextValue: JsonViewerContextValue = {
    indentWidth,
    defaultInspectDepth,
    enableClipboard,
    targetPath,
    setTargetPath,
    searchMatchPath,
    searchText,
    expandAll,
    showKeyQuotes,
    hideDescriptions: schema?.hideDescriptions ?? false,
    openapiMode: openapi?.mode,
    renderRef: schema?.renderRef,
    renderDescription: schema?.renderDescription,
  };

  return (
    <JsonViewerContext value={contextValue}>
      <MatchTerms terms={searchText ? [foldText(searchText)] : []}>
        <div
          data-openapi-mode={openapi?.mode}
          className="group/json-viewer text-foreground font-mono text-sm leading-normal wrap-break-word whitespace-pre-line"
        >
          <JsonNode value={value} path={[]} keyName={false} depth={0} />
        </div>
      </MatchTerms>
    </JsonViewerContext>
  );
}
