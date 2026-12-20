// review:unreviewed

import { LinkIcon } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { addLinkFile } from '~/modules/common/uploader/helpers/uppy-helpers';
import { SourceStage } from '~/modules/common/uploader/source-stage';
import type { CustomUppy } from '~/modules/common/uploader/types';
import type { UppyEvents } from '~/modules/common/uploader/use-uppy-upload';
import { Button } from '~/modules/ui/button';
import { Input } from '~/modules/ui/input';
import { cn } from '~/utils/cn';

interface LinkPanelProps {
  uppy: CustomUppy;
  hasFiles: boolean;
  onLink: UppyEvents['onLink'];
}

/** Adds a web page as a link where `onLink` takes it, or else the file the address points to, then empties the field. */
export function LinkPanel({ uppy, hasFiles, onLink }: LinkPanelProps) {
  const { t } = useTranslation();
  const isMobile = useBreakpointBelow('sm');
  const [link, setLink] = useState('');
  const [isAdding, setIsAdding] = useState(false);

  // Uppy reports a link it cannot fetch through its info messages, and the field keeps it
  const add = async (event: FormEvent) => {
    event.preventDefault();
    // React passes a submit up to the dialog's opener: a form around an editor would save with it.
    event.stopPropagation();
    setIsAdding(true);
    const url = link.trim();
    const added = (await onLink?.(url, !hasFiles)) || !!(await addLinkFile(uppy, url));
    setIsAdding(false);
    if (added) setLink('');
  };

  const form = (
    <form className={cn('flex items-center gap-2', hasFiles && 'bg-muted rounded-md p-3')} onSubmit={add}>
      <Input
        type="url"
        required
        // A phone opens its keyboard once the field is tapped
        autoFocus={!isMobile}
        aria-label={t('c:link')}
        placeholder={t('c:placeholder.link')}
        value={link}
        onChange={(event) => setLink(event.target.value)}
      />
      <Button type="submit" variant={hasFiles ? 'outline' : 'default'} loading={isAdding}>
        {t('c:add')}
      </Button>
    </form>
  );

  if (hasFiles) return form;
  return (
    <SourceStage icon={LinkIcon} controls={form}>
      <div className="grid gap-1">
        <p className="text-sm font-medium">{t(onLink ? 'c:add_link' : 'c:add_from_web')}</p>
        <p className="text-muted-foreground text-sm">{t(onLink ? 'c:add_link.text' : 'c:add_from_web.text')}</p>
      </div>
    </SourceStage>
  );
}
