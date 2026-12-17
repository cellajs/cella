// review:unreviewed

let held: (PromiseWithResolvers<void> & { onUpdate: () => void }) | undefined;

/**
 * Keeps Vite's updates and reloads of this tab waiting while a block is open: the text never moves under the caret.
 * They run in order after `releaseUpdates`, which `onUpdate` may call once one is there.
 */
export function holdUpdates(onUpdate: () => void) {
  held = { ...Promise.withResolvers<void>(), onUpdate };
}

export function releaseUpdates() {
  held?.resolve();
  held = undefined;
}

if (import.meta.hot) {
  // Vite awaits what these listeners return; after a lost connection it reloads the page
  const wait = () => {
    const waiting = held?.promise;
    held?.onUpdate();
    return waiting;
  };
  import.meta.hot.on('vite:beforeUpdate', wait);
  import.meta.hot.on('vite:beforeFullReload', wait);
  import.meta.hot.on('vite:ws:disconnect', wait);
}
