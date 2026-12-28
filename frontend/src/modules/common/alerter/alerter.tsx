// review:unreviewed

import { Fragment } from 'react';
import { getTools, resolvePlacementList } from '~/lib/placements';

/** The banners of a layout: a module adds one as a tool of the slot, and the app hides one in `appConfig.arrangements`. */
export function Alerter({ slot }: { slot: 'app.alerts' | 'public.alerts' }) {
  return resolvePlacementList(slot, getTools(slot)).map(({ id, render }) => <Fragment key={id}>{render(undefined)}</Fragment>);
}
