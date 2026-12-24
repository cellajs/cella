// review:unreviewed

import { Suspense } from 'react';
import { appConfig, isChannel } from 'shared';
import { getTools, type Slot, type SlotContexts } from '~/lib/placements';
import type { EnrichedChannel } from '~/modules/entities/types';
import { lazyNamed } from '~/utils/lazy-named';

const LtiTabHost = lazyNamed(() => import('~/modules/lti-platform/lti-tab-host'), 'LtiTabHost');

interface SlotTabHostProps<S extends Slot> {
  slot: S;
  toolId: string;
  context: SlotContexts[S];
  /** In a tab dialog: an LTI tab that is gone closes it. */
  onGone?: () => void;
}

const isChannelContext = (context: unknown): context is EnrichedChannel =>
  typeof context === 'object' &&
  context !== null &&
  'entityType' in context &&
  typeof context.entityType === 'string' &&
  isChannel(context.entityType);

/** On a channel, a `toolId` that matches no registry tool may name an LTI tool's tab. */
export function SlotTabHost<S extends Slot>({ slot, toolId, context, onGone }: SlotTabHostProps<S>) {
  const tool = getTools(slot).find((candidate) => candidate.id === toolId);
  if (tool) return <Suspense fallback={null}>{tool.render(context)}</Suspense>;
  if (!appConfig.has.ltiPlatform || !isChannelContext(context)) return null;
  return (
    <Suspense fallback={null}>
      <LtiTabHost channel={context} tabId={toolId} onGone={onGone} />
    </Suspense>
  );
}
