// review:unreviewed

import { FilePanelExtension, FormattingToolbarExtension, SideMenuExtension, SuggestionMenu } from '@blocknote/core/extensions';
import { useExtension } from '@blocknote/react';
import type { FocusEventHandler, RefObject } from 'react';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';

interface UseSmartBlurOptions {
  editor: CustomBlockNoteEditor;
  containerRef: RefObject<HTMLDivElement | null>;
  onBlur: () => void;
}

/** Calls `onBlur` only when focus leaves the editor, not when it moves into BlockNote's menus or the container. */
export function useSmartBlur({ editor, containerRef, onBlur }: UseSmartBlurOptions): FocusEventHandler {
  // `useExtension` subscribes to nothing: a menu that shows or hides does not render the editor again
  const sideMenu = useExtension(SideMenuExtension, { editor });
  const suggestionMenu = useExtension(SuggestionMenu, { editor });
  const formattingToolbar = useExtension(FormattingToolbarExtension, { editor });
  const filePanel = useExtension(FilePanelExtension, { editor });

  return (event) => {
    if (sideMenu.store.state?.show || formattingToolbar.store.state || suggestionMenu.shown() || filePanel.store.state) return;

    const nextFocused = event.relatedTarget;
    if (nextFocused && containerRef.current?.contains(nextFocused)) return;

    onBlur();
  };
}
