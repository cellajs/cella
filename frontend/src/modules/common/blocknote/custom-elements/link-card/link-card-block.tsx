// review:unreviewed

import { createReactBlockSpec, type ReactCustomBlockRenderProps, useExtensionState } from '@blocknote/react';
import { CopyIcon, EllipsisVerticalIcon, ExternalLinkIcon, LayoutGridIcon, LinkIcon, PlayIcon, TextCursorIcon, Trash2Icon } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { linkCardConfig } from 'shared/documents/blocknote-schema-configs';
import { isLinkCardUrl, safeLinkCardProps } from 'shared/documents/validate-block-media-urls';
import { linkHostname } from '~/modules/attachment/helpers/link-attachment';
import { editorPropsExtension } from '~/modules/common/blocknote/custom-elements/media/editor-props-extension';
import { fileGroupExtension, fileGroupStore, type MemberLayout } from '~/modules/common/blocknote/custom-elements/media/file-group-extension';
import { naturalShapeLimit } from '~/modules/common/blocknote/custom-elements/media/fit-picture';
import { PlayButton } from '~/modules/common/blocknote/custom-elements/media/media-tile';
import { DropdownActionItem, DropdownActionSeparator } from '~/modules/common/dropdowner/dropdown-action-item';
import { DropdownCopyItem } from '~/modules/common/dropdowner/dropdown-copy-item';
import { dropdowner } from '~/modules/common/dropdowner/dropdowner-store';
import { LinkPlayer } from '~/modules/common/link-player';

type LinkCardRenderProps = ReactCustomBlockRenderProps<typeof linkCardConfig>;

interface LinkTileProps {
  props: LinkCardRenderProps['block']['props'];
  /** Undefined for a link that is no member of a file group, as one nested below a block: it shows as its text. */
  layout: MemberLayout | undefined;
  /** True behind a "+N" tile, where the picture is not loaded. */
  hidden?: boolean;
  /** The live editor's play state; without `onPlay`, the static render loads the player through `usePlayingInPlace`. */
  playing?: boolean;
  onPlay?: () => void;
  children?: ReactNode;
}

/** A card in the text takes a video's shape at its widest. */
const naturalShapeStyle = { width: `${naturalShapeLimit.width}px`, aspectRatio: '16 / 9' };

/**
 * A link's tile among the file tiles, or in the text: the page's picture, its site and its title. A click opens the page in a
 * new browser tab; the play button of a video page loads the player its site declares in place of the picture.
 */
function LinkTile({ props, layout, hidden = false, playing = false, onPlay, children }: LinkTileProps) {
  const { url, title, image, icon, playerUrl } = safeLinkCardProps(props);
  // An open document may hold what a client wrote through Yjs: a url that is no link shows as its text.
  if (!url) return <p>{typeof props.url === 'string' ? props.url : ''}</p>;

  const link = { href: url, target: '_blank', rel: 'noopener noreferrer', contentEditable: false } as const;
  const hostname = linkHostname(url);
  if (!layout) {
    return (
      <p>
        <a {...link}>{title || url}</a>
      </p>
    );
  }

  const shown = !hidden && image;
  const player = !hidden && playerUrl ? { url: playerUrl, title: title || hostname } : undefined;
  const video = props.type === 'video';
  const naturalShape = layout === 'naturalShape';
  return (
    <div
      className="bn-file-tile"
      data-type="link"
      data-view={playing && player ? 'playing' : shown ? 'image' : 'icon'}
      data-scrim={(video && shown) || undefined}
      data-natural-shape={naturalShape ? '' : undefined}
      style={naturalShape ? naturalShapeStyle : undefined}
    >
      {/* `data-link-card` keeps the editor's link rules (styles.css) and the file viewer's click off the tile */}
      <a {...link} data-link-card="" className="bn-file-tile-face" title={title || url} draggable={false}>
        {shown ? (
          <img className="bn-file-tile-image" src={image} alt="" draggable={false} />
        ) : (
          <span className="bn-file-tile-icon">
            <LinkIcon className="size-8" strokeWidth={1.5} aria-hidden />
          </span>
        )}
        {video && shown && !player && (
          <span className="bn-file-tile-play">
            <PlayIcon className="size-4.5" fill="currentColor" aria-hidden />
          </span>
        )}
        <span className="bn-file-tile-label">
          <span className="bn-file-tile-extension" data-kind="link">
            {!hidden && icon && <img src={icon} alt="" draggable={false} />}
            {hostname}
          </span>
          <span className="bn-file-tile-name">{title || hostname}</span>
        </span>
      </a>
      {player && playing && <LinkPlayer src={player.url} title={player.title} className="bn-file-tile-image" />}
      {player && !playing && <PlayButton onClick={onPlay} player={onPlay ? undefined : player} />}
      {children}
    </div>
  );
}

function LinkActions({ block, editor }: LinkCardRenderProps) {
  const { t } = useTranslation();
  const { url, title, playerUrl } = safeLinkCardProps(block.props);
  const inText = block.props.look === 'inline';

  const openMenu = (trigger: HTMLButtonElement) =>
    dropdowner.getState().create(
      <>
        <DropdownActionItem icon={ExternalLinkIcon} onSelect={() => window.open(url, '_blank', 'noopener,noreferrer')}>
          {t('c:open_link')}
        </DropdownActionItem>
        <DropdownCopyItem icon={CopyIcon} value={url} doneText={t('c:copied')}>
          {t('c:copy_link')}
        </DropdownCopyItem>
        {editor.isEditable && (
          <>
            <DropdownActionSeparator />
            {playerUrl && (
              <DropdownActionItem
                icon={inText ? LayoutGridIcon : TextCursorIcon}
                onSelect={() => editor.updateBlock(block.id, { props: { look: inText ? 'tile' : 'inline' } })}
              >
                {t(inText ? 'c:show_as_tile' : 'c:show_in_text')}
              </DropdownActionItem>
            )}
            <DropdownActionItem icon={Trash2Icon} onSelect={() => editor.removeBlocks([block.id])}>
              {t('c:remove')}
            </DropdownActionItem>
          </>
        )}
      </>,
      {
        id: `link-actions-${block.id}`,
        triggerRef: { current: trigger },
        align: 'end',
        kind: 'menu',
        lead: title || linkHostname(url),
        popupClassName: 'min-w-44',
      },
    );

  return (
    <div className="bn-file-actions" contentEditable={false}>
      <button
        type="button"
        className="bn-file-action"
        data-menu
        aria-label={t('c:link_actions')}
        onClick={({ currentTarget }) => openMenu(currentTarget)}
      >
        <EllipsisVerticalIcon className="size-4" />
      </button>
    </div>
  );
}

function LiveLinkCard({ block, editor }: LinkCardRenderProps) {
  const layout = useExtensionState(fileGroupExtension, { editor, selector: (state) => state.members.get(block.id) });
  const editable = useExtensionState(editorPropsExtension, { editor, selector: (state) => state.editable });
  const hidden = useExtensionState(fileGroupExtension, { editor, selector: (state) => state.hidden.has(block.id) }) && !editable;
  const [playing, setPlaying] = useState(false);
  return (
    <LinkTile props={block.props} layout={layout} hidden={hidden} playing={playing} onPlay={() => setPlaying(true)}>
      <LinkActions block={block} editor={editor} />
    </LinkTile>
  );
}

function LinkCardBlock({ block, editor }: LinkCardRenderProps) {
  if (!editor.headless) return <LiveLinkCard block={block} editor={editor} />;
  const { members, hidden } = fileGroupStore(editor).state;
  return <LinkTile props={block.props} layout={members.get(block.id)} hidden={hidden.has(block.id)} />;
}

/** A link attachment in a document: a tile of a file group, drawn from its own props, which a reader without the row still shows. */
export const linkCardBlock = createReactBlockSpec(linkCardConfig, {
  render: LinkCardBlock,
  toExternalHTML: ({ block }) => {
    const { url, title } = safeLinkCardProps(block.props);
    return <p>{isLinkCardUrl(url) ? <a href={url}>{title || url}</a> : url}</p>;
  },
});
