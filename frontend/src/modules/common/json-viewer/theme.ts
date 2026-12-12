// review status:unreviewed

import { tw } from '~/utils/tw';

/** Each color matches its part in `code-theme.ts`: a schema reads alike as JSON and as code. */
export const jsonViewerTheme = {
  string: tw('text-foreground'),
  number: tw('text-code-number'),
  boolean: tw('text-code-boolean'),
  null: tw('text-muted-foreground'),
  key: tw('text-code-key'),
  bracket: tw('text-muted-foreground group-data-[openapi-mode=schema]/json-viewer:hidden'),
  index: tw('text-muted-foreground text-xs'),
  schemaType: tw('text-code-type italic'),
  badge: tw('rounded px-1 py-0.5 text-xs'),
  required: tw('text-muted-foreground'),
  matchBadge: tw('bg-(--match-bg) text-(--match-fg)'),
};
