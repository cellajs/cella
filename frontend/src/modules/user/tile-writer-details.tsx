// review:unreviewed

import type { ActorRef } from 'sdk';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import { ExpandableTileDetail, TileDateDetail } from '~/modules/common/expandable-tile';
import { useOpenUserSheet } from '~/modules/user/use-open-user-sheet';

interface TileWriterDetailProps {
  label: string;
  /** Null once the person is deleted: the detail is left out. */
  writer: ActorRef | null;
  newRow?: boolean;
}

export function TileWriterDetail({ label, writer, newRow }: TileWriterDetailProps) {
  const openProfile = useOpenUserSheet();
  if (!writer) return null;

  const content = (
    <>
      <EntityAvatar entity={{ ...writer, entityType: 'user' }} className="size-5 shrink-0" />
      <span className="truncate">{writer.name}</span>
    </>
  );

  return (
    <ExpandableTileDetail label={label} wide="phone" newRow={newRow}>
      {openProfile ? (
        <button
          type="button"
          className="focus-effect active:press link-reveal inline-flex max-w-full items-center gap-1.5 rounded-md whitespace-nowrap"
          onClick={() => openProfile(writer.id)}
        >
          {content}
        </button>
      ) : (
        <span className="inline-flex max-w-full items-center gap-1.5 whitespace-nowrap">{content}</span>
      )}
    </ExpandableTileDetail>
  );
}

interface TileWriterDetailsProps {
  byLabel: string;
  by: ActorRef | null;
  atLabel: string;
  at: string | null;
}

/** Who did something to what the tile shows and when, on a row of their own. */
export function TileWriterDetails({ byLabel, by, atLabel, at }: TileWriterDetailsProps) {
  return (
    <>
      <TileWriterDetail label={byLabel} writer={by} newRow />
      {at && <TileDateDetail label={atLabel} date={at} newRow={!by} />}
    </>
  );
}
