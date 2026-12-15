// review:unreviewed

import type { ReactNode } from 'react';
import type { JsonPath } from '~/modules/docs/json-viewer/utils';

/** 'spec' makes each `$ref` a link to its target; 'schema' hides required arrays and shows keywords as labels */
export type JsonViewerOpenapi =
  | { mode: 'spec' }
  | {
      mode: 'schema';
      /** Leaves out `description` keywords (default: false) */
      hideDescriptions?: boolean;
      /** Renders a `ref` label and an `extendsRef` value from the full `$ref` (default: the schema name) */
      renderRef?: (ref: string) => ReactNode;
      /** Renders a description's text under its field (default: the text) */
      renderDescription?: (text: string) => ReactNode;
    };

export interface JsonViewerProps {
  value: unknown;
  /** Levels expanded on first render (default: 3) */
  defaultInspectDepth?: number;
  /** A copy button on each object and array row (default: false) */
  enableClipboard?: boolean;
  /** Indent width in characters (default: 2) */
  indentWidth?: number;
  openapi?: JsonViewerOpenapi;
  searchText?: string;
  /** Overrides `defaultInspectDepth`. */
  expandAll?: boolean;
  /** The current search match (one of `matchRowPaths`); nodes along it expand and its row scrolls into view */
  searchMatchPath?: JsonPath | null;
  /** Default: true */
  showKeyQuotes?: boolean;
}
