import { FilePanelExtension } from '@blocknote/core/extensions';
import { useBlockNoteEditor, useExtension, useExtensionState } from '@blocknote/react';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { customSchema } from '~/modules/common/blocknote/blocknote-schema';
import { mediaUploadsExtension, setAddAt } from '~/modules/common/blocknote/custom-elements/media/media-uploads-extension';
import { type UploadingMedia, type UploadTarget, UppyFilePanel } from '~/modules/common/blocknote/custom-file-panel/uppy-upload-panel';
import { focusEditor } from '~/modules/common/blocknote/helpers/focus-editor';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';

/** Live editor handle the bridge keeps current, so the host targets the latest editor after a remount. */
interface EditorHandle {
  editor: CustomBlockNoteEditor;
  closeFilePanel: () => void;
}

/** Bridge → host channel: the editor reports what opened its upload dialog and which editor is live. */
interface UploadHostApi {
  openFor: (target: UploadTarget) => void;
  registerEditor: (handle: EditorHandle | null) => void;
}

const UploadHostContext = createContext<UploadHostApi | null>(null);

export const useUploadHost = () => useContext(UploadHostContext);

/** Reports what opened the upload dialog, a block's file panel or an "Add files" press, and the live editor up to `UploadHostProvider`; closing is host-driven. */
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

/** Owns the Uppy dialog outside the editor subtree, where a mid-upload remount cannot tear it down; a `FilePanelBridge` reports the target and editor. */
export function UploadHostProvider({ media, children }: { media: UploadingMedia; children: ReactNode }) {
  const [target, setTarget] = useState<UploadTarget | null>(null);
  const [handle, setHandle] = useState<EditorHandle | null>(null);

  // Stable API object: the setters are referentially stable, so the bridge's effects never re-run on it.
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
