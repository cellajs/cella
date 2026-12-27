// review:unreviewed

import { FilePanelExtension } from '@blocknote/core/extensions';
import { useBlockNoteEditor, useExtension, useExtensionState } from '@blocknote/react';
import { createContext, type ReactNode, use, useEffect, useState } from 'react';
import { editorBlockNoteSchema } from '~/modules/common/blocknote/blocknote-schema';
import { focusEditor } from '~/modules/common/blocknote/helpers/focus-editor';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';
import { EditorUploadDialog, type UploadingMedia, type UploadTarget } from '~/modules/common/blocknote/uploads/editor-upload-dialog';
import { mediaUploadsExtension, setAddAt } from '~/modules/common/blocknote/uploads/media-uploads-extension';

/** The bridge keeps this current: after a remount the host targets the latest editor. */
interface EditorHandle {
  editor: CustomBlockNoteEditor;
  media: UploadingMedia;
  closeFilePanel: () => void;
}

interface UploadHostApi {
  openFor: (target: UploadTarget) => void;
  registerEditor: (handle: EditorHandle | null) => void;
}

const UploadHostContext = createContext<UploadHostApi | null>(null);

/** Reports the dialog's target and the live editor to `UploadHostProvider`, which handles closing. */
function FilePanelBridge({ host, media }: { host: UploadHostApi; media: UploadingMedia }) {
  const editor = useBlockNoteEditor(editorBlockNoteSchema);
  const filePanel = useExtension(FilePanelExtension);
  const activeBlockId = useExtensionState(FilePanelExtension);
  const addAt = useExtensionState(mediaUploadsExtension, { selector: (state) => state.addAt });

  useEffect(() => {
    const closeFilePanel = () => {
      filePanel.closeMenu();
      setAddAt(editor, null);
    };
    host.registerEditor({ editor, media, closeFilePanel });
    return () => host.registerEditor(null);
  }, [editor, media, filePanel, host]);

  useEffect(() => {
    if (activeBlockId) host.openFor({ blockId: activeBlockId, adds: false });
  }, [activeBlockId, host]);

  useEffect(() => {
    if (addAt) host.openFor({ ...addAt, adds: true });
  }, [addAt, host]);

  return null;
}

/** The editor's upload dialog goes through the nearest host, or a host of its own inside the editor. */
export function EditorFilePanel({ media }: { media?: UploadingMedia }) {
  const host = use(UploadHostContext);

  if (!media) return null;
  if (host) return <FilePanelBridge host={host} media={media} />;
  return (
    <UploadHostProvider>
      <EditorFilePanel media={media} />
    </UploadHostProvider>
  );
}

/** Holds the Uppy dialog outside the editor subtree, where a remount mid-upload cannot tear it down. */
export function UploadHostProvider({ children }: { children: ReactNode }) {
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
    <UploadHostContext value={api}>
      {children}
      {handle && target && (
        <EditorUploadDialog
          key={`${target.adds ? target.look : 'fill'}:${target.blockId}`}
          media={handle.media}
          target={target}
          editor={handle.editor}
          onClose={close}
        />
      )}
    </UploadHostContext>
  );
}
