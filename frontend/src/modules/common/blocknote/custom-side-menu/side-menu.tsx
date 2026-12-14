// review:unreviewed

import { SideMenuExtension } from '@blocknote/core/extensions';
import {
  type BlockTypeSelectItem,
  blockTypeSelectItems,
  SideMenu,
  SideMenuController,
  useExtension,
  useExtensionState,
  usePortalElement,
} from '@blocknote/react';
import { ArrowDownIcon, ArrowUpIcon, GripVerticalIcon, Trash2Icon } from 'lucide-react';
import { type ComponentProps, type DragEvent, type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getChecklistTypeItem } from '~/modules/common/blocknote/custom-elements/checklist/checklist-item-block';
import { fileGroupExtension, fileGroupSelection } from '~/modules/common/blocknote/custom-elements/media/file-group-extension';
import type { FileGroup } from '~/modules/common/blocknote/custom-elements/media/file-groups';
import { focusEditor } from '~/modules/common/blocknote/helpers/focus-editor';
import { useBlockNoteComponents } from '~/modules/common/blocknote/hooks/use-blocknote-components';
import type { CustomBlock, CustomBlockNoteEditor, CustomBlockNoteMenuProps, CustomBlockTypes } from '~/modules/common/blocknote/types';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '~/modules/ui/dropdown-menu';

export function CustomSideMenu({ editor, allowedTypes, headingLevels }: CustomBlockNoteMenuProps) {
  return <SideMenuController sideMenu={() => <BlockSideMenu {...{ editor, allowedTypes, headingLevels }} />} />;
}

// Tiles wrap by a container query on the editor's width: only the laid-out blocks give their relative position.
const offsetBetween = (editor: CustomBlockNoteEditor, fromId: string, toId: string) => {
  const rectOf = (id: string) => editor.domElement?.querySelector(`.bn-block-outer[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect();
  const [from, to] = [rectOf(fromId), rectOf(toId)];
  return from && to ? { x: to.left - from.left, y: to.top - from.top } : { x: 0, y: 0 };
};

function BlockSideMenu({ editor, allowedTypes, headingLevels }: CustomBlockNoteMenuProps) {
  const block = useExtensionState(SideMenuExtension, { editor, selector: (state) => state?.block });
  const group = useExtensionState(fileGroupExtension, {
    editor,
    selector: (state) =>
      block && state.members.get(block.id) === 'tile' ? state.groups.find(({ blockIds }) => blockIds.includes(block.id)) : undefined,
  });
  if (block === undefined) return null;
  return (
    <SideMenu>
      {group && <GroupHandle editor={editor} group={group} offset={offsetBetween(editor, block.id, group.blockIds[0])} />}
      <DragHandle {...{ block, editor, allowedTypes, headingLevels }} insideTile={!!group} />
    </SideMenu>
  );
}

interface HandleProps extends Pick<ComponentProps<'button'>, 'style'> {
  label: string;
  onDragStart: (event: DragEvent<HTMLButtonElement>) => void;
  /** The menu's items; call `close` after an item that changes the document. */
  menu: (close: () => void) => ReactNode;
}

// Controlled click-only state keeps a drag mousedown from opening Base UI's menu.
function Handle({ label, onDragStart, menu, ...buttonProps }: HandleProps) {
  const portalElement = usePortalElement();
  const sideMenu = useExtension(SideMenuExtension);
  const [menuOpen, setMenuOpen] = useState(false);
  const isDraggingRef = useRef(false);

  const handleDragStart = (event: DragEvent<HTMLButtonElement>) => {
    isDraggingRef.current = true;
    setMenuOpen(false);
    onDragStart(event);
  };

  const handleDragEnd = () => {
    sideMenu.blockDragEnd();
    // Delay reset so a residual click after drag doesn't reopen the menu
    requestAnimationFrame(() => {
      isDraggingRef.current = false;
    });
  };

  const handleClick = () => {
    if (isDraggingRef.current) return;
    const open = !menuOpen;
    if (open) sideMenu.freezeMenu();
    else sideMenu.unfreezeMenu();
    setMenuOpen(open);
  };

  const closeMenu = () => {
    setMenuOpen(false);
    sideMenu.unfreezeMenu();
  };

  const gripButton = (
    <button
      type="button"
      draggable
      className="bn-button text-muted-foreground cursor-grab"
      aria-label={label}
      {...buttonProps}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onClick={handleClick}
    >
      <GripVerticalIcon className="size-5.5" data-test="dragHandle" />
    </button>
  );

  return (
    <DropdownMenu
      open={menuOpen}
      onOpenChange={(open, details) => {
        // onClick handles every open and close, so only external dismiss events (escape, outside press) apply here.
        if (details.reason === 'trigger-press') return;
        setMenuOpen(open);
        if (!open) sideMenu.unfreezeMenu();
      }}
    >
      <DropdownMenuTrigger render={gripButton} />
      <DropdownMenuContent container={portalElement} side="left" className="bn-menu-dropdown bn-drag-handle-menu">
        {menu(closeMenu)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface DragHandleProps extends CustomBlockNoteMenuProps {
  block: CustomBlock;
  /** The handle sits in the tile's corner: beside a grouped tile is the group's handle or the tile to its left. */
  insideTile: boolean;
}

function DragHandle({ block, editor, allowedTypes, headingLevels, insideTile }: DragHandleProps) {
  const { t } = useTranslation();
  const sideMenu = useExtension(SideMenuExtension);
  return (
    <Handle
      label={t('c:reorder')}
      data-inside-tile={insideTile || undefined}
      onDragStart={(event) => sideMenu.blockDragStart(event, block)}
      menu={(close) => (
        <>
          <MoveBlockItems editor={editor} block={block} onMoved={close} />
          <BlockTypeItems {...{ editor, block, allowedTypes, headingLevels }} />
        </>
      )}
    />
  );
}

interface GroupHandleProps {
  editor: CustomBlockNoteEditor;
  group: FileGroup;
  /** The first tile's position relative to the hovered tile, which the side menu stands beside. */
  offset: { x: number; y: number };
}

/** Sits beside the group's first tile for any hovered tile; drags, moves or removes the group's files together. */
function GroupHandle({ editor, group, offset }: GroupHandleProps) {
  const { t } = useTranslation();
  const sideMenu = useExtension(SideMenuExtension);

  const handleDragStart = (event: DragEvent<HTMLButtonElement>) => {
    const view = editor.prosemirrorView;
    const selection = view && fileGroupSelection(view.state.doc, group);
    const first = editor.getBlock(group.blockIds[0]);
    if (!view || !selection || !first) return event.preventDefault();
    // A drag from a block inside a selection of several takes the whole selection
    view.dispatch(view.state.tr.setSelection(selection));
    sideMenu.blockDragStart(event, first);
  };

  return (
    <Handle
      label={t('c:move_files')}
      data-group-handle
      style={{ transform: `translate(${offset.x}px, ${offset.y}px)` }}
      onDragStart={handleDragStart}
      menu={(close) => <FileGroupItems editor={editor} blockIds={group.blockIds} onDone={close} />}
    />
  );
}

const moveBlocks = (editor: CustomBlockNoteEditor, blockIds: readonly string[], direction: 'up' | 'down') => {
  const edge = editor.getBlock(direction === 'up' ? blockIds[0] : blockIds[blockIds.length - 1]);
  const neighbour = edge && (direction === 'up' ? editor.getPrevBlock(edge) : editor.getNextBlock(edge));
  if (!neighbour) return;
  editor.transact(() => {
    const blocks = blockIds.flatMap((id) => editor.getBlock(id) ?? []);
    editor.removeBlocks(blocks);
    editor.insertBlocks(blocks, neighbour, direction === 'up' ? 'before' : 'after');
  });
};

interface FileGroupItemsProps {
  editor: CustomBlockNoteEditor;
  blockIds: readonly string[];
  onDone: () => void;
}

function FileGroupItems({ editor, blockIds, onDone }: FileGroupItemsProps) {
  const { t } = useTranslation();
  const Components = useBlockNoteComponents();
  if (!editor.isEditable) return null;

  const items = [
    { key: 'up', icon: <ArrowUpIcon className="size-4" />, label: t('c:move_up'), run: () => moveBlocks(editor, blockIds, 'up') },
    { key: 'down', icon: <ArrowDownIcon className="size-4" />, label: t('c:move_down'), run: () => moveBlocks(editor, blockIds, 'down') },
    { key: 'remove', icon: <Trash2Icon className="size-4" />, label: t('c:remove'), run: () => editor.removeBlocks([...blockIds]) },
  ];
  return items.map(({ key, icon, label, run }) => (
    <Components.Generic.Menu.Item
      key={key}
      className="bn-menu-item"
      icon={icon}
      onClick={() => {
        run();
        onDone();
      }}
    >
      {label}
    </Components.Generic.Menu.Item>
  ));
}

interface MoveBlockItemsProps {
  editor: CustomBlockNoteEditor;
  block: CustomBlock;
  onMoved: () => void;
}

/** Moves the block one place, for a pointer that cannot drag; the keyboard has the editor's own shortcut. */
function MoveBlockItems({ editor, block, onMoved }: MoveBlockItemsProps) {
  const { t } = useTranslation();
  const Components = useBlockNoteComponents();
  if (!editor.isEditable) return null;

  return (
    <>
      <Components.Generic.Menu.Item
        className="bn-menu-item"
        icon={<ArrowUpIcon className="size-4" />}
        onClick={() => {
          editor.moveBlocksUp(block);
          onMoved();
        }}
      >
        {t('c:move_up')}
      </Components.Generic.Menu.Item>
      <Components.Generic.Menu.Item
        className="bn-menu-item"
        icon={<ArrowDownIcon className="size-4" />}
        onClick={() => {
          editor.moveBlocksDown(block);
          onMoved();
        }}
      >
        {t('c:move_down')}
      </Components.Generic.Menu.Item>
    </>
  );
}

const blockTypeSwitchTypes: CustomBlockTypes[] = ['heading', 'paragraph', 'bulletListItem', 'numberedListItem', 'checklistItem'];

type SwitchTypeItem = BlockTypeSelectItem & { type: CustomBlockTypes };

const getBlockTypeItems = (
  editor: CustomBlockNoteEditor,
  allowedTypes: CustomBlockTypes[],
  headingLevels: CustomBlockNoteMenuProps['headingLevels'],
): SwitchTypeItem[] => {
  const switchTypes: readonly string[] = blockTypeSwitchTypes.filter((type) => allowedTypes.includes(type));
  const isAllowedPlainHeading = (props: BlockTypeSelectItem['props']) =>
    !props?.isToggleable && headingLevels.some((level) => level === props?.level);
  return [...blockTypeSelectItems(editor), getChecklistTypeItem()].filter(
    (item): item is SwitchTypeItem => switchTypes.includes(item.type) && (item.type !== 'heading' || isAllowedPlainHeading(item.props)),
  );
};

const isCurrentBlockType = (item: BlockTypeSelectItem, block: CustomBlock) => {
  const blockProps: Record<string, unknown> = block.props;
  return item.type === block.type && Object.entries(item.props ?? {}).every(([name, value]) => blockProps[name] === value);
};

interface BlockTypeItemsProps extends CustomBlockNoteMenuProps {
  block: CustomBlock;
}

function BlockTypeItems({ editor, block, allowedTypes, headingLevels }: BlockTypeItemsProps) {
  const Components = useBlockNoteComponents();
  const sideMenu = useExtension(SideMenuExtension);

  const items = getBlockTypeItems(editor, allowedTypes, headingLevels);
  if (!editor.isEditable || !items.some((item) => item.type === block.type)) return null;

  const switchType = (item: SwitchTypeItem) => {
    editor.updateBlock(block, { type: item.type, props: item.props });
    sideMenu.unfreezeMenu();
    // Refocus the editor so the open side menu does not block the blur update.
    setTimeout(() => focusEditor(editor, block.id), 0);
  };

  return items.map((item) => (
    <Components.Generic.Menu.Item
      className="bn-menu-item"
      key={item.name}
      onClick={() => switchType(item)}
      icon={<item.icon className="size-4" />}
      checked={isCurrentBlockType(item, block)}
    >
      {item.name}
    </Components.Generic.Menu.Item>
  ));
}
