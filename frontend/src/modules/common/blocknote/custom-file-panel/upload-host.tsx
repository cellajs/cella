// review status:unreviewed

import { FilePanelExtension } from '@blocknote/core/extensions';
import { useBlockNoteEditor, useExtension, useExtensionState } from '@blocknote/react';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { customSchema } from '~/modules/common/blocknote/blocknote-schema';
import { mediaUploadsExtension, setAddAt } from '~/modules/common/blocknote/custom-elements/media/media-uploads-extension';
import { type UploadingMedia, type UploadTarget, UppyFilePanel } from '~/modules/common/blocknote/custom-file-panel/uppy-upload-panel';
import { focusEditor } from '~/modules/common/blocknote/helpers/focus-editor';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';

/** The bridge keeps this current: after a remount the host targets the latest editor. */
interface EditorHandle {
  editor: CustomBlockNoteEditor;
  closeFilePanel: () => void;
}

interface UploadHostApi {
  openFor: (target: UploadTarget) => void;
  registerEditor: (handle: EditorHandle | null) => void;
}

const UploadHostContext = createContext<UploadHostApi | null>(null);

export const useUploadHost = () => useContext(UploadHostContext);

/** Reports the dialog's target and the live editor to `UploadHostProvider`, which handles closing. */
export function FilePanelBridge({ host }: { host: UploadHostApi }) {
  const editor = useBlockNoteEditor(customSchema);
  const filePanel = useExtension(FilePanelExtension);
  const activeBlockId = useExtensionState(FilePanelExtension);
  const addAt = useExtensionState(mediaUploadsExtension, { selector: (state) => state.addAt });

  useEffect(() => {
    const closeFilePanel = () => {
      filePanel.closeMenu();
      setAddAt(editor, null);
    };
    host.registerEditor({ editor, closeFilePanel });
    return () => host.registerEditor(null);
  }, [editor, filePanel, host]);

  useEffect(() => {
    if (activeBlockId) host.openFor({ blockId: activeBlockId, adds: false });
  }, [activeBlockId, host]);

  useEffect(() => {
    if (addAt) host.openFor({ blockId: addAt, adds: true });
  }, [addAt, host]);

  return null;
}

/** Holds the Uppy dialog outside the editor subtree, where a remount mid-upload cannot tear it down. */
export function UploadHostProvider({ media, children }: { media: UploadingMedia; children: ReactNode }) {
  const [target, setTarget] = useState<UploadTarget | null>(null);
  const [handle, setHandle] = useState<EditorHandle | null>(null);

  // Stable across renders: the bridge's effects depend on it and must not re-run.
  const [api] = useState<UploadHostApi>(() => ({ openFor: setTarget, registerEditor: setHandle }));

  const close = () => {
    handle?.closeFilePanel();
    if (handle) focusEditor(handle.editor);
    setTarget(null);
  };

  return (
    <UploadHostContext.Provider value={api}>
      {children}
      {handle && target !== null && <UppyFilePanel media={media} target={target} editor={handle.editor} onClose={close} />}
    </UploadHostContext.Provider>
  );
}
