// review status:unreviewed

import { useComponentsContext } from '@blocknote/react';

export function useBlockNoteComponents() {
  const components = useComponentsContext();
  if (!components) throw new Error('useBlockNoteComponents must be used inside a BlockNote view');
  return components;
}
