// review status:unreviewed

import { createContext, type ReactNode, useContext } from 'react';
import type { DataType, JsonViewerOpenapi } from '~/modules/common/json-viewer/types';
import type { JsonPath } from '~/modules/common/json-viewer/utils';

export interface JsonViewerContextValue {
  indentWidth: number;
  defaultInspectDepth: number;
  enableClipboard: boolean;
  /** The mode's own renderer: a `$ref` link in spec mode, an `extendsRef` in schema mode with `renderRef` */
  dataType: DataType | null;
  /** Path from $ref navigation; nodes along it expand, the node at its end scrolls into view and flashes */
  targetPath: string[] | null;
  setTargetPath: (path: string[]) => void;
  searchMatchPath: JsonPath | null;
  searchText: string;
  expandAll: boolean;
  showKeyQuotes: boolean;
  hideDescriptions: boolean;
  openapiMode?: JsonViewerOpenapi['mode'];
  renderRef?: (ref: string) => ReactNode;
  renderDescription?: (text: string) => ReactNode;
}

export const JsonViewerContext = createContext<JsonViewerContextValue | null>(null);

export function useJsonViewerContext() {
  const context = useContext(JsonViewerContext);
  if (!context) throw new Error('useJsonViewerContext must be used within a <JsonViewer />');
  return context;
}
