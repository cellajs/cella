import { type ComponentProps, type ReactNode, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { YjsDocScope } from 'shared';
import type { YjsRefusal } from 'shared/documents/yjs-protocol';
import { useDelayedFlag } from '~/hooks/use-delayed-flag';
import { useOnlineManager } from '~/hooks/use-online-manager';
import type { TKey } from '~/lib/i18n-locales';
import { BlockNote } from '~/modules/common/blocknote/blocknote-editor';
import { settledDocument } from '~/modules/common/blocknote/custom-file-panel/file-insertion';
import { UploadHostProvider } from '~/modules/common/blocknote/custom-file-panel/upload-host';
import { EditorStatus } from '~/modules/common/blocknote/editor-status';
import { BlockNoteFullHtml } from '~/modules/common/blocknote/lazy-full-html';
import { useYjsToken } from '~/modules/common/yjs/use-yjs-token';
import { useCreatePending, useYjsConnection } from '~/modules/common/yjs/yjs-connections';
import { isYjsEnabled, useStoredYDoc } from '~/modules/common/yjs/yjs-store';
import { useCurrentUser } from '~/modules/user/user-store';
import { getRandomColor } from '~/utils/random-color';

type PassthroughProps = Omit<ComponentProps<typeof BlockNote>, 'collaboration' | 'defaultValue' | 'updateData' | 'onBeforeLoad' | 'id'>;

type CollaborativeBlockNoteProps = PassthroughProps &
  YjsDocScope & {
    /** Unconditional update permission. Without it the static shows, and no token is fetched or connection opened; the relay re-verifies. */
    canEdit: boolean;
    /** Stored description blocks, which the static renders: the entity row's source of truth outside a session. */
    description: string | null;
    /** Commits the editor's document: a cache patch while collaborative, a REST write for a type with Yjs off. */
    updateData: (description: string, collaborative: boolean) => Promise<void> | void;
    /** The static, shown whenever no live editor is; `null` renders none. Defaults to `description` rendered as HTML. */
    waitingFallback?: ReactNode;
  };

type CollaborativeHostProps = PassthroughProps &
  Pick<CollaborativeBlockNoteProps, 'updateData' | 'description'> & { scope: YjsDocScope; staticView: ReactNode };

/** How long a connection may take before the static says it is connecting: a quick one shows no notice, so its swap to the editor does not reflow. */
const connectingNoticeMs = 1_000;

const refusalTexts: Record<YjsRefusal | 'other', TKey> = {
  'too-large': 'c:description_too_large.text',
  'too-deep': 'c:description_too_deep.text',
  other: 'c:description_refused.text',
};

/**
 * BlockNote host for an entity description, with one save mode fixed by config: with Yjs on, a collaborative editor that
 * saves through the relay (or the API's HTTP routes); with Yjs off, a standalone one writing through `updateData`.
 * Without edit rights, the static alone.
 */
export function CollaborativeBlockNote({
  entityType,
  entityId,
  tenantId,
  organizationId,
  canEdit,
  description,
  updateData,
  waitingFallback,
  ...blockNoteProps
}: CollaborativeBlockNoteProps) {
  const { className, dense, clickOpensPreview, media, zipName, documentKey } = blockNoteProps;

  const descriptionHtml = (
    <Suspense fallback={null}>
      <BlockNoteFullHtml
        id={`blocknote-${entityId}-static`}
        defaultValue={description ?? ''}
        {...{ tenantId, organizationId, className, dense, clickOpensPreview, zipName, documentKey }}
      />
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
    // Built from `description` and writing through `updateData`. Unmount and navigation commit only after a user change;
    // navigation compares with the description current then.
    <BlockNote
      id={`blocknote-${entityId}`}
      defaultValue={description ?? undefined}
      updateData={(blocks) => void updateData(blocks, false)}
      onBeforeLoad={(editor) => {
        const strBlocks = JSON.stringify(settledDocument(editor));
        if (strBlocks !== description) void updateData(strBlocks, false);
      }}
      {...blockNoteProps}
    />
  );

  // The upload dialog renders above the editor so it survives an editor remount.
  return media?.upload ? <UploadHostProvider media={{ ...media, upload: media.upload }}>{host}</UploadHostProvider> : host;
}

/** The live editor once the connection is ready, the static with a status until then and once the document cannot be edited. */
function CollaborativeHost({ scope, description, updateData, staticView, ...blockNoteProps }: CollaborativeHostProps) {
  const { entityId } = scope;
  const { t } = useTranslation();
  const user = useCurrentUser();
  const isOnline = useOnlineManager();
  // Stable random color for cursor labels
  const [userColor] = useState(getRandomColor);

  // A token asked for before the entity's create landed would answer 404, read as a deletion.
  const createWaiting = useCreatePending(entityId);
  const { token, denied: tokenDenied, deleted: tokenDeleted } = useYjsToken({ ...scope, enabled: isOnline && !createWaiting });

  // A stored document opens without a token, offline too: its editor mounts from storage.
  const stored = useStoredYDoc(scope)?.stored ?? false;
  // Once ready, the connection stays for the mount, also when its token is refused: a stopped editor shows what was typed.
  const [joinedId, setJoinedId] = useState<string | null>(null);
  // Offline, a document never stored here opens from the description, which the server seeds alike.
  const connection = useYjsConnection({
    ...scope,
    enabled: !!token || stored || joinedId === entityId || !isOnline,
    offlineSeed: { description },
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

  // Not ready (nothing typed into it yet), or nothing left to edit: unsaved edits are offered as a copy, outside the editor.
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
        // The refusal's line shows alone: both ask to shorten the same description
        fillStatus={!connection.refusal}
        onFocus={() => {
          connection.markStored();
          blockNoteProps.onFocus?.();
        }}
        // Nothing typed after the session ended could reach a server; offline, edits are kept until a server saved them.
        editable={blockNoteProps.editable !== false && !stopped}
      />
    </>
  );
}
