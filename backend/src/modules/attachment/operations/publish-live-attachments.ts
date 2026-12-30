// review:unreviewed

import { isUnpublishedDraft } from 'shared';
import type { ActorContext } from '#/core/context';
import { dispatchMutation } from '#/lib/mutation-bus';
import { publishDraftAttachments } from '#/modules/attachment/attachment-queries';

interface AttachmentHost {
  publishedAt: string | null;
  /** The ids of the files the row embeds. */
  attachments: string[];
}

/**
 * Publishes the actor's draft files that the live ones of `rows` embed, inside the write that makes or keeps those rows live.
 * A host with drafts calls it on create, on publish and when an update changes `attachments`. A reader of the row cannot open a file that is still a draft.
 * @public
 */
export async function publishLiveAttachments(txCtx: ActorContext, rows: AttachmentHost[], now: string): Promise<void> {
  const ids = [...new Set(rows.filter((row) => !isUnpublishedDraft(row)).flatMap((row) => row.attachments))];
  const { before, after } = await publishDraftAttachments(txCtx, { ids, now });
  if (after.length) await dispatchMutation(txCtx, 'attachment.updated', { before, after });
}
