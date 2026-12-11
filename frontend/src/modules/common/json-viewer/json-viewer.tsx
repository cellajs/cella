// review status:unreviewed

import { useState } from 'react';
import { foldText } from 'shared/utils/text-match';
import { JsonViewerContext, type JsonViewerContextValue, useJsonViewerContext } from '~/modules/common/json-viewer/context';
import { JsonNode } from '~/modules/common/json-viewer/json-node';
import type { DataType, DataTypeProps, JsonViewerProps } from '~/modules/common/json-viewer/types';
import { MatchScope } from '~/modules/common/match-highlight/match-scope';

function parseRefPath(refPath: string): string[] {
  if (!refPath.startsWith('#/')) return [];
  return refPath.slice(2).split('/');
}

function RefButton({ value }: DataTypeProps<string>) {
  const { setTargetPath } = useJsonViewerContext();
  return (
    <button
      type="button"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setTargetPath(parseRefPath(value));
      }}
      className="link-reveal text-primary cursor-pointer text-left text-sm wrap-anywhere"
    >
      "{value}"
    </button>
  );
}

const refDataType: DataType<string> = {
  is: (value, path) => path[path.length - 1] === '$ref' && typeof value === 'string' && value.startsWith('#/'),
  Component: RefButton,
};

function ExtendsRef({ value }: DataTypeProps<string>) {
  const { renderRef } = useJsonViewerContext();
  return renderRef?.(value);
}

const extendsRefDataType: DataType<string> = {
  is: (value, path) => path[path.length - 1] === 'extendsRef' && typeof value === 'string',
  Component: ExtendsRef,
};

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
  const dataType = openapi?.mode === 'spec' ? refDataType : schema?.renderRef ? extendsRefDataType : null;

  const contextValue: JsonViewerContextValue = {
    indentWidth,
    defaultInspectDepth,
    enableClipboard,
    dataType,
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
    <JsonViewerContext.Provider value={contextValue}>
      <MatchScope terms={searchText ? [foldText(searchText)] : []}>
        <div
          data-openapi-mode={openapi?.mode}
          className="group/json-viewer text-foreground font-mono text-sm leading-normal wrap-break-word whitespace-pre-line"
        >
          <JsonNode value={value} path={[]} keyName={false} depth={0} />
        </div>
      </MatchScope>
    </JsonViewerContext.Provider>
  );
}
