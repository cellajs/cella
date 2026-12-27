// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { CloudOffIcon, LoaderCircleIcon } from 'lucide-react';
import { type ComponentProps, type ReactNode, Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { YjsDocKey } from 'shared';
import type { YjsRejection } from 'shared/documents/yjs-protocol';
import { useDelayedFlag } from '~/hooks/use-delayed-flag';
import { useOnlineManager } from '~/hooks/use-online-manager';
import type { TKey } from '~/lib/i18n-locales';
import { BlockNote } from '~/modules/common/blocknote/blocknote-editor';
import { checklistExtension } from '~/modules/common/blocknote/custom-elements/checklist/checklist-extension';
import { EditorStatus } from '~/modules/common/blocknote/editor-status';
import { LazyBlockNoteFullHtml } from '~/modules/common/blocknote/lazy-full-html';
import type { DocumentFiles } from '~/modules/common/blocknote/types';
import { UploadHostProvider } from '~/modules/common/blocknote/uploads/upload-host';
import { type DescriptionConnection, setDescriptionConnection } from '~/modules/common/description/description-connection-store';
import { getRandomColor } from '~/modules/common/description/random-color';
import { isYjsEnabled } from '~/modules/common/yjs/boot';
import { usableToken, yjsTokenQueryOptions, yjsTokenRejection } from '~/modules/common/yjs/query';
import { useCreatePending, useIsStoredYDoc, useYjsConnection } from '~/modules/common/yjs/use-yjs-connection';
import { useCurrentUser } from '~/modules/user/user-store';

// The fill status follows the connection's rejection, which shows its own line; the connection decides `editable`.
type PassthroughProps = Omit<
  ComponentProps<typeof BlockNote>,
  'collaboration' | 'defaultValue' | 'onCommit' | 'id' | 'showFillStatus' | 'editable' | 'files'
>;

interface CollaborativeBlockNoteProps extends PassthroughProps, YjsDocKey {
  /**
   * Unconditional update permission, which the relay checks again.
   * Without it no token is fetched and no connection opens.
   */
  canEdit: boolean;
  /** Stored description blocks: the source of truth outside a collaborative session. */
  description: string | null;
  /** Commits the editor's document: a cache patch while collaborative, a REST write for a type with Yjs off. */
  onCommit: (description: string, collaborative: boolean) => Promise<void> | void;
  /** Shown while there is no live editor; `null` renders nothing. */
  waitingFallback?: ReactNode;
  /** The document's ids and its entity id as `documentKey` fill the rest. */
  files?: Pick<DocumentFiles, 'zipName' | 'opensPreview'>;
  /**
   * Where connecting and offline show: by default a tag under the description's end, out of the flow.
   * `host` shows nothing but a screen reader's status: the host reads `useDescriptionConnection`.
   */
  connectionStatus?: 'tag' | 'host';
}

interface CollaborativeHostProps extends PassthroughProps, Pick<CollaborativeBlockNoteProps, 'onCommit' | 'description'> {
  files: DocumentFiles;
  docRef: YjsDocKey;
  staticView: ReactNode;
  connectionStatus: 'tag' | 'host';
}

/** Delay before "connecting" shows: a connection quicker than this swaps to the editor with no tag shown. */
const connectingNoticeMs = 1_000;

const togglingChecklist = checklistExtension({ toggles: true });

/**
 * A token still pending this long opens the editor on the offline seed: the API's own limit for a late response.
 * A seed built online can carry another seed id than the relay's, which rebuilds the editor once a token lands.
 */
const tokenLateMs = 3_000;

const rejectionTexts: Record<YjsRejection | 'other', TKey> = {
  'too-large': 'c:description_too_large.text',
  'too-deep': 'c:description_too_deep.text',
  other: 'c:description_rejected.text',
};

const connectionTexts: Record<DescriptionConnection, TKey> = {
  connecting: 'c:connecting',
  offline: 'c:offline',
  'offline-unsaved': 'c:offline_edits_kept',
};

/** With Yjs on, saves through the relay or the API's HTTP routes; with Yjs off, through `onCommit`. */
export function CollaborativeBlockNote({
  entityType,
  entityId,
  organizationId,
  canEdit,
  description,
  onCommit,
  waitingFallback,
  files: hostFiles,
  connectionStatus = 'tag',
  ...hostProps
}: CollaborativeBlockNoteProps) {
  const files: DocumentFiles = { organizationId, documentKey: entityId, ...hostFiles };
  // An editor here saves every edit: its checkboxes toggle. A caller's own instance comes first and wins.
  const blockNoteProps = { ...hostProps, files, extensions: [...(hostProps.extensions ?? []), togglingChecklist] };
  const { className, dense, upload } = hostProps;

  const descriptionHtml = (
    <Suspense fallback={null}>
      <LazyBlockNoteFullHtml id={`blocknote-${entityId}-static`} defaultValue={description ?? ''} {...{ className, dense, files }} />
    </Suspense>
  );
  const staticView = waitingFallback === undefined ? descriptionHtml : waitingFallback;

  if (!canEdit) return staticView;
  const host = isYjsEnabled() ? (
    <CollaborativeHost
      {...blockNoteProps}
      docRef={{ entityType, entityId, organizationId }}
      description={description}
      onCommit={onCommit}
      staticView={staticView}
      connectionStatus={connectionStatus}
    />
  ) : (
    <BlockNote
      id={`blocknote-${entityId}`}
      defaultValue={description ?? undefined}
      onCommit={(blocks) => void onCommit(blocks, false)}
      {...blockNoteProps}
    />
  );

  // The provider wraps the editor: its upload dialog survives an editor remount.
  return upload ? <UploadHostProvider>{host}</UploadHostProvider> : host;
}

function CollaborativeHost({ docRef, description, onCommit, staticView, connectionStatus, ...blockNoteProps }: CollaborativeHostProps) {
  const { entityId } = docRef;
  const { t } = useTranslation();
  const user = useCurrentUser();
  const isOnline = useOnlineManager();
  const [userColor] = useState(getRandomColor);

  // A token asked for while the entity's create is pending would get a 404, which reads as a deletion.
  const createWaiting = useCreatePending(entityId);
  const tokenQuery = useQuery({ ...yjsTokenQueryOptions(docRef), enabled: isOnline && !createWaiting });
  const token = usableToken(tokenQuery.data, tokenQuery.error);
  const tokenRejection = yjsTokenRejection(tokenQuery.error);

  // A stored document opens without a token, offline too: its editor mounts from storage.
  const stored = useIsStoredYDoc(docRef);
  // Online with an API that never responds, as behind a captive portal, the probe takes seconds more to call it offline.
  const tokenLate = useDelayedFlag(isOnline && !token && !stored && !createWaiting && !tokenRejection, tokenLateMs);
  // Once ready, the connection stays for the mount even after a token rejection: a stopped editor shows what was typed.
  const [joinedId, setJoinedId] = useState<string | null>(null);
  // Offline, a document never stored here opens from `description`, the same seed the server uses.
  const connection = useYjsConnection({
    ...docRef,
    enabled: !!token || stored || joinedId === entityId || !isOnline || tokenLate,
    offlineSeed: { description, online: tokenLate },
  });
  const ready = connection?.phase === 'ready' || (connection?.phase === 'ended' && connection.wasReady);
  if (ready && joinedId !== entityId) setJoinedId(entityId);

  // A 404 is a deletion and a 403 lost edit rights, from the token route, the HTTP routes or the relay's close.
  const endReason = tokenRejection ?? (connection?.phase === 'ended' ? connection.reason : null);
  const transport = connection?.phase === 'ready' ? connection.transport : 'none';
  // Not ready yet, or ready from storage before either transport synced it.
  const connecting = isOnline && !endReason && transport === 'none';
  const connectingNoticed = useDelayedFlag(connecting, connectingNoticeMs);

  // A line of the description's own: it takes the place of any connection state.
  const statusText = () => {
    if (endReason === 'deleted') return t('c:deleted');
    if (endReason === 'denied') return t('c:read_only');
    if (endReason === 'expired') return t('error:sync_token_expired.text');
    if (endReason) return t('c:collaboration_stopped.text');
    if (isOnline && transport === 'http') return t('c:sync_limited.text');
    return null;
  };
  const status = statusText();

  const connectionFor = (): DescriptionConnection | null => {
    if (status) return null;
    if (!isOnline) return ready && connection?.unsaved ? 'offline-unsaved' : 'offline';
    return connectingNoticed ? 'connecting' : null;
  };
  const connectionState = connectionFor();

  useEffect(() => {
    setDescriptionConnection(entityId, connectionState);
    return () => setDescriptionConnection(entityId, null);
  }, [entityId, connectionState]);
  const connectionView = <ConnectionStatus connection={connectionState} placement={connectionStatus} />;

  // Not ready means nothing typed yet; with nothing left to edit, unsaved edits are offered as a copy.
  if (!connection || !ready || endReason === 'deleted' || endReason === 'denied' || endReason === 'rejected') {
    return (
      <>
        {status && <EditorStatus text={status} />}
        {staticView}
        {connectionView}
      </>
    );
  }

  return (
    <>
      {status && <EditorStatus text={status} />}
      {connection.rejection && !endReason && <EditorStatus text={t(rejectionTexts[connection.rejection])} />}
      {connection.storageFailed && <EditorStatus text={t('c:storage_unavailable.text')} />}
      <BlockNote
        // New per rebuilt document, so the editor binds the new fragment.
        key={connection.rebuilds}
        id={`blocknote-${entityId}`}
        onCommit={(blocks) => void onCommit(blocks, true)}
        collaboration={{
          provider: { awareness: connection.awareness },
          fragment: connection.fragment,
          user: { name: user.name, color: userColor },
          holdDocument: connection.holdDocument,
          presenceLive: connection.presenceLive,
        }}
        {...blockNoteProps}
        // The rejection's line shows alone: it and the fill status both ask to shorten the description
        showFillStatus={!connection.rejection}
        onFocus={() => {
          connection.setStored();
          blockNoteProps.onFocus?.();
        }}
        // Nothing typed after the session ended can reach the Yjs relay; offline edits are kept until the Yjs relay saves them.
        editable={!endReason}
      />
      {connectionView}
    </>
  );
}

/** Connecting and offline, out of the flow: the description never moves as they come and go. */
function ConnectionStatus({ connection, placement }: { connection: DescriptionConnection | null; placement: 'tag' | 'host' }) {
  const { t } = useTranslation();
  if (placement === 'host') {
    return (
      connection && (
        <span role="status" className="sr-only">
          {t(connectionTexts[connection])}
        </span>
      )
    );
  }
  return (
    <div className="relative h-0">
      {connection && (
        <p
          role="status"
          className="bg-muted text-muted-foreground pointer-events-none absolute top-0.5 right-0 inline-flex items-center gap-1 rounded-full px-2 text-xs leading-[1.125rem] whitespace-nowrap"
        >
          {connection === 'connecting' ? <LoaderCircleIcon className="size-3 animate-spin" /> : <CloudOffIcon className="size-3" />}
          {t(connectionTexts[connection])}
        </p>
      )}
    </div>
  );
}
