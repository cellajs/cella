// review:flipvanhaaren status:reviewed (2026-12-12, 44fdc8b0)

import type { Decorator } from '@storybook/react-vite';
import { QueryClientProvider, type QueryKey } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, type RegisteredRouter, RouterProvider } from '@tanstack/react-router';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { queryClient } from '~/query/query-client';
import { setRouter } from '~/routes/-router-instance';

/** `parameters.app` of a story rendered through `withApp`. */
export interface AppStoryParameters {
  /** Initial URL of the in-memory router, search params included. */
  url?: string;
  /** Query cache entries written before the story renders. */
  queryData?: [QueryKey, unknown][];
}

const StoryContext = createContext<ReactNode>(null);

// The route reads the story from `StoryContext`: an args change re-renders it without a new router.
const rootRoute = createRootRoute({ component: () => useContext(StoryContext) });

function AppHarness({ url, queryData, children }: Required<AppStoryParameters> & { children: ReactNode }) {
  const [router] = useState(() => {
    queryClient.clear();
    for (const [key, data] of queryData) queryClient.setQueryData(key, data);

    const created = createRouter({ routeTree: rootRoute, history: createMemoryHistory({ initialEntries: [url] }) });
    // Overlay providers and query helpers reach the router through getRouter(), outside React.
    setRouter(created as unknown as RegisteredRouter);
    return created;
  });

  return (
    <QueryClientProvider client={queryClient}>
      <StoryContext.Provider value={children}>
        <RouterProvider router={router} />
      </StoryContext.Provider>
    </QueryClientProvider>
  );
}

/** A component that reads search params with a strict `from` needs `strict: false` to render in this decorator. */
export const withApp: Decorator = (Story, { parameters }) => {
  const { url = '/', queryData = [] } = (parameters.app ?? {}) as AppStoryParameters;
  return (
    <AppHarness url={url} queryData={queryData}>
      <Story />
    </AppHarness>
  );
};
