// review:unreviewed

import { insertOrUpdateBlockForSlashMenu } from '@blocknote/core/extensions';
import { createReactBlockSpec, type ReactCustomBlockRenderProps } from '@blocknote/react';
import i18n from 'i18next';
import { CircleAlertIcon, CircleCheckIcon, CircleXIcon, InfoIcon, MessageCircleIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { type NotifyType, notifyConfig } from 'shared/documents/blocknote-schema-configs';
import { objectEntries } from 'shared/utils/object-keys';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';
import { DropdownActionGroup, DropdownActionItem } from '~/modules/common/dropdowner/dropdown-action-item';
import { dropdowner } from '~/modules/common/dropdowner/dropdowner-store';
import type { IconComponent } from '~/modules/common/icons/types';
import { cn } from '~/utils/cn';

/** In menu order. */
const notifyOptions = {
  warning: { titleKey: 'c:warning', icon: CircleAlertIcon },
  error: { titleKey: 'c:error', icon: CircleXIcon },
  info: { titleKey: 'c:info', icon: InfoIcon },
  success: { titleKey: 'c:success', icon: CircleCheckIcon },
} as const satisfies Record<NotifyType, { titleKey: string; icon: IconComponent }>;

function NotifyBlock({ block, editor, contentRef }: ReactCustomBlockRenderProps<typeof notifyConfig>) {
  const { t } = useTranslation();
  // A stored value outside the four renders as a warning.
  const { icon: Icon } = notifyOptions[block.props.type] ?? notifyOptions.warning;

  const openTypeMenu = (trigger: HTMLButtonElement) =>
    dropdowner.getState().create(
      <DropdownActionGroup label={t('c:notify_type')}>
        {objectEntries(notifyOptions).map(([value, { icon: OptionIcon, titleKey }]) => (
          <DropdownActionItem key={value} onSelect={() => editor.updateBlock(block, { type: 'notify', props: { type: value } })}>
            <OptionIcon className="notify-icon" data-notify-icon-type={value} />
            {t(titleKey)}
          </DropdownActionItem>
        ))}
      </DropdownActionGroup>,
      { id: `notify-type-${block.id}`, triggerRef: { current: trigger }, kind: 'menu' },
    );

  return (
    <div className="notify" data-notify-type={block.props.type}>
      <button
        type="button"
        className="notify-icon-wrapper"
        contentEditable={false}
        aria-label={t('c:notify_type')}
        disabled={!editor.isEditable}
        onClick={(event) => openTypeMenu(event.currentTarget)}
      >
        <Icon className={cn('notify-icon size-4.5', !editor.isEditable && 'cursor-default')} data-notify-icon-type={block.props.type} />
      </button>
      <div className="inline-content" ref={contentRef} />
    </div>
  );
}

export const notifyBlock = createReactBlockSpec(notifyConfig, {
  render: NotifyBlock,
  // A blockquote led by its title, which Markdown keeps as `> **Warning:** …`; the editor's markup carries a menu.
  toExternalHTML: ({ block, contentRef }) => {
    const title = i18n.t((notifyOptions[block.props.type] ?? notifyOptions.warning).titleKey);
    return (
      <blockquote>
        <p>
          {title && <strong>{title}: </strong>}
          <span ref={contentRef} />
        </p>
      </blockquote>
    );
  },
});

export const getNotifySlashItem = (editor: CustomBlockNoteEditor) => ({
  title: i18n.t('c:notify'),
  key: 'notify',
  onItemClick: () => {
    insertOrUpdateBlockForSlashMenu(editor, { type: 'notify' });
  },
  aliases: ['notify', 'notification', 'emphasize', 'warning', 'error', 'info', 'success'],
  icon: <MessageCircleIcon />,
});
