// review status:unreviewed

import { Suspense } from 'react';
import { getTools, resolvePlacementList, type SlotContexts } from '~/lib/placements';

const slot = 'user.profile';

export function UserProfileContent({ user, organizationId }: SlotContexts[typeof slot]) {
  const tools = resolvePlacementList(slot, getTools(slot));

  return (
    <>
      {tools.map((tool) => (
        <Suspense key={tool.id} fallback={null}>
          {tool.render({ user, organizationId })}
        </Suspense>
      ))}
    </>
  );
}
