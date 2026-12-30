// review:unreviewed

import { QueryErrorResetBoundary } from '@tanstack/react-query';
import { useLocation } from '@tanstack/react-router';
import { type ReactNode, Suspense, startTransition, use } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { getTools, type PlacementDescriptor, type SettingsSlot } from '~/lib/placements';
import { AsideAnchor } from '~/modules/common/aside-anchor';
import { ErrorPlaceholder } from '~/modules/common/content-placeholder';
import { ToolCard } from '~/modules/common/tool-card';

interface ToolCardsProps<TContext> {
  slot: SettingsSlot;
  /** The slot's tools the viewer sees, in order. */
  tools: readonly (PlacementDescriptor & { render: (context: TContext) => ReactNode })[];
  context: TContext;
}

/** A settings page's cards, all shown at once. Until then one blank card fills the screen, at the section in the URL or the first. */
export function ToolCards<TContext>({ slot, tools, context }: ToolCardsProps<TContext>) {
  const hash = useLocation({ select: (location) => location.hash });
  const inView = tools.find(({ id }) => id === hash) ?? tools.at(0);

  return (
    <div className="flex flex-col gap-8">
      {tools.map((tool) => (
        // Around the boundary: the scroll spy observes only the anchors present when the menu mounts
        <AsideAnchor key={tool.id} id={tool.id}>
          <Suspense
            fallback={
              tool === inView && (
                <ToolCard title={tool.label} resource={tool.resource} className="min-h-[80dvh]">
                  {null}
                </ToolCard>
              )
            }
          >
            <CardBoundary tool={tool}>
              <SlotCode slot={slot}>{tool.render(context)}</SlotCode>
            </CardBoundary>
          </Suspense>
        </AsideAnchor>
      ))}
    </div>
  );
}

/** A card that fails shows its error in its own frame, with a retry: the rest of the settings page stays usable. */
function CardBoundary({ tool, children }: { tool: PlacementDescriptor; children: ReactNode }) {
  return (
    <QueryErrorResetBoundary>
      {({ reset }) => (
        <ErrorBoundary
          onReset={reset}
          fallbackRender={({ error, resetErrorBoundary }) => (
            <ToolCard title={tool.label} resource={tool.resource}>
              {/* In a transition: the failed card stays up while its read runs again */}
              {error instanceof Error && <ErrorPlaceholder error={error} size="sm" onRetry={() => startTransition(resetErrorBoundary)} />}
            </ToolCard>
          )}
        >
          {children}
        </ErrorBoundary>
      )}
    </QueryErrorResetBoundary>
  );
}

/** Holds a card until every card of the slot has its code: one that arrives early moves down as those above it arrive. */
function SlotCode({ slot, children }: { slot: SettingsSlot; children: ReactNode }) {
  use(loadSlotCode(slot));
  return children;
}

const codeBySlot = new Map<SettingsSlot, Promise<unknown>>();

/** Returns one promise per slot, since `use` needs the same one on every render. */
function loadSlotCode(slot: SettingsSlot): Promise<unknown> {
  const loading = codeBySlot.get(slot) ?? Promise.all(getTools(slot).map((tool) => tool.preload?.()));
  codeBySlot.set(slot, loading);
  return loading;
}
