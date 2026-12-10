import { type ComponentProps, type ReactNode, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { YjsDocRef } from 'shared';
import type { YjsRefusal } from 'shared/documents/yjs-protocol';
import { useDelayedFlag } from '~/hooks/use-delayed-flag';
import { useOnlineManager } from '~/hooks/use-online-manager';
import type { TKey } from '~/lib/i18n-locales';
import { BlockNote } from '~/modules/common/blocknote/blocknote-editor';
import { UploadHostProvider } from '~/modules/common/blocknote/custom-file-panel/upload-host';
import { EditorStatus } from '~/modules/common/blocknote/editor-status';
import { BlockNoteFullHtml } from '~/modules/common/blocknote/lazy-full-html';
import type { DocumentFiles } from '~/modules/common/blocknote/types';
import { useYjsToken } from '~/modules/common/yjs/use-yjs-token';
import { useCreatePending, useYjsConnection } from '~/modules/common/yjs/yjs-connections';
import { isYjsEnabled, useStoredYDoc } from '~/modules/common/yjs/yjs-store';
import { useCurrentUser } from '~/modules/user/user-store';
import { getRandomColor } from '~/utils/random-color';

// The fill status follows the session's refusal, which shows its own line; the session decides `editable`.
type PassthroughProps = Omit<
  ComponentProps<typeof BlockNote>,
  'collaboration' | 'defaultValue' | 'updateData' | 'id' | 'fillStatus' | 'editable' | 'files'
>;

type CollaborativeBlockNoteProps = PassthroughProps &
  YjsDocRef & {
    /**
     * Unconditional update permission, which the relay checks again.
     * Without it no token is fetched and no connection opens.
     */
    canEdit: boolean;
    /** Stored description blocks: the source of truth outside a collaborative session. */
    description: string | null;
    /** Commits the editor's document: a cache patch while collaborative, a REST write for a type with Yjs off. */
    updateData: (description: string, collaborative: boolean) => Promise<void> | void;
    /** Shown while there is no live editor; `null` renders nothing. */
    waitingFallback?: ReactNode;
    /** The document's ids and its entity id as `documentKey` fill the rest. */
    files?: Pick<DocumentFiles, 'zipName' | 'opensPreview'>;
  };

type CollaborativeHostProps = PassthroughProps &
  Pick<CollaborativeBlockNoteProps, 'updateData' | 'description'> & { files: DocumentFiles; scope: YjsDocRef; staticView: ReactNode };

/** Delay before "connecting" shows: a connection quicker than this swaps to the editor without a reflow. */
const connectingNoticeMs = 1_000;

/**
 * A token unanswered this long opens the editor on the offline seed: the API's own mark for a late response.
 * A seed built online can belong to another generation than the relay's, which rebuilds the editor once a token lands.
 */
const tokenLateMs = 3_000;

const refusalTexts: Record<YjsRefusal | 'other', TKey> = {
  'too-large': 'c:description_too_large.text',
  'too-deep': 'c:description_too_deep.text',
  other: 'c:description_refused.text',
};

/** With Yjs on, saves through the relay or the API's HTTP routes; with Yjs off, through `updateData`. */
export function CollaborativeBlockNote({
  entityType,
  entityId,
  tenantId,
  organizationId,
  canEdit,
  description,
  updateData,
  waitingFallback,
  files: hostFiles,
  ...hostProps
}: CollaborativeBlockNoteProps) {
  const files: DocumentFiles = { organizationId, tenantId, documentKey: entityId, ...hostFiles };
  const blockNoteProps = { ...hostProps, files };
  const { className, dense, upload } = hostProps;

  const descriptionHtml = (
    <Suspense fallback={null}>
      <BlockNoteFullHtml id={`blocknote-${entityId}-static`} defaultValue={description ?? ''} {...{ className, dense, files }} />
    </Suspense>
  );
  const staticView = waitingFallback === undefined ? descriptionHtml : waitingFallback;

  if (!canEdit) return staticView;
  const host = isYjsEnabled() ? (
    <CollaborativeHost
      {...blockNoteProps}
      scope={{ entityType, entityId, tenantId, organizationId }}
      description={description}
      updateData={updateData}
      staticView={staticView}
    />
  ) : (
    <BlockNote
      id={`blocknote-${entityId}`}
      defaultValue={description ?? undefined}
      updateData={(blocks) => void updateData(blocks, false)}
      {...blockNoteProps}
    />
  );

  // The provider wraps the editor: its upload dialog survives an editor remount.
  return upload ? <UploadHostProvider media={{ organizationId, tenantId, upload }}>{host}</UploadHostProvider> : host;
}

function CollaborativeHost({ scope, description, updateData, staticView, ...blockNoteProps }: CollaborativeHostProps) {
  const { entityId } = scope;
  const { t } = useTranslation();
  const user = useCurrentUser();
  const isOnline = useOnlineManager();
  const [userColor] = useState(getRandomColor);

  // A token asked for while the entity's create is pending would answer 404, which reads as a deletion.
  const createWaiting = useCreatePending(entityId);
  const { token, denied: tokenDenied, deleted: tokenDeleted } = useYjsToken({ ...scope, enabled: isOnline && !createWaiting });

  // A stored document opens without a token, offline too: its editor mounts from storage.
  const stored = useStoredYDoc(scope)?.stored ?? false;
  // Online with an API that never answers, as behind a captive portal, the probe takes seconds more to call it offline.
  const tokenLate = useDelayedFlag(isOnline && !token && !stored && !createWaiting && !tokenDenied && !tokenDeleted, tokenLateMs);
  // Once ready, the connection stays for the mount even after a token refusal: a stopped editor shows what was typed.
  const [joinedId, setJoinedId] = useState<string | null>(null);
  // Offline, a document never stored here opens from `description`, the same seed the server uses.
  const connection = useYjsConnection({
    ...scope,
    enabled: !!token || stored || joinedId === entityId || !isOnline || tokenLate,
    offlineSeed: { description, online: tokenLate },
  });
  if (connection?.ready && joinedId !== entityId) setJoinedId(entityId);

  const stopped = connection?.stopped ?? false;
  const stopReason = connection?.stopReason ?? null;
  // The token or HTTP routes answered 404, or the relay closed with 4410: the document went with the entity.
  const deleted = tokenDeleted || (connection?.deleted ?? false);
  // Edit rights withdrawn: the token or HTTP routes answered 403, or the relay closed with 4003.
  const denied = tokenDenied || stopReason === 'denied';
  // Not ready yet, or ready from storage before either transport synced it.
  const connecting = isOnline && !denied && !deleted && !stopped && (!connection?.ready || connection.transport === 'none');
  const connectingNoticed = useDelayedFlag(connecting, connectingNoticeMs);

  const statusText = () => {
    if (deleted) return t('c:deleted');
    if (denied) return t('c:read_only');
    if (stopped) return stopReason === 'expired' ? t('error:sync_token_expired.text') : t('c:collaboration_stopped.text');
    if (!isOnline) return t(connection?.ready && connection.unsynced ? 'c:collaboration_offline.text' : 'c:offline');
    if (connection?.transport === 'http') return t('c:sync_limited.text');
    return connectingNoticed ? t('c:connecting') : null;
  };
  const status = statusText();

  // Not ready means nothing typed yet; with nothing left to edit, unsaved edits are offered as a copy.
  if (!connection?.ready || deleted || denied || stopReason === 'refused') {
    return (
      <>
        {status && <EditorStatus text={status} />}
        {staticView}
      </>
    );
  }

  return (
    <>
      {status && <EditorStatus text={status} />}
      {connection.refusal && !stopped && <EditorStatus text={t(refusalTexts[connection.refusal])} />}
      {connection.storageFailed && <EditorStatus text={t('c:storage_unavailable.text')} />}
      <BlockNote
        // New per rebuilt document, so the editor binds the fresh fragment.
        key={connection.rebuilds}
        id={`blocknote-${entityId}`}
        updateData={(blocks) => void updateData(blocks, true)}
        collaboration={{
          provider: { awareness: connection.awareness },
          fragment: connection.fragment,
          user: { name: user.name, color: userColor },
          holdDocument: connection.holdDocument,
          presenceLive: connection.presence,
        }}
        {...blockNoteProps}
        // The refusal's line shows alone: it and the fill status both ask to shorten the description
        fillStatus={!connection.refusal}
        onFocus={() => {
          connection.markStored();
          blockNoteProps.onFocus?.();
        }}
        // Nothing typed after the session ended can reach a server; offline edits are kept until a server saves them.
        editable={!stopped}
      />
    </>
  );
}
