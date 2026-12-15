// review:unreviewed

import { createContext, type ReactNode, use } from 'react';
import type { JsonViewerOpenapi } from '~/modules/docs/json-viewer/types';
import type { JsonPath } from '~/modules/docs/json-viewer/utils';

export interface JsonViewerContextValue {
  indentWidth: number;
  defaultInspectDepth: number;
  enableClipboard: boolean;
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
  const context = use(JsonViewerContext);
  if (!context) throw new Error('useJsonViewerContext must be used within a <JsonViewer />');
  return context;
}
