// review:unreviewed

import { LinkIcon } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { linkHostname } from 'shared/documents/validate-block-media-urls';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import type { LinkAttachment } from '~/modules/attachment/helpers/link-attachment';
import { toaster } from '~/modules/common/toaster/toaster';
import { addLinkFile } from '~/modules/common/uploader/helpers/uppy-helpers';
import { SourceStage } from '~/modules/common/uploader/source-stage';
import type { CustomUppy } from '~/modules/common/uploader/types';
import type { LinkSource } from '~/modules/common/uploader/use-uppy-upload';
import { Button } from '~/modules/ui/button';
import { Input } from '~/modules/ui/input';
import { cn } from '~/utils/cn';

/** The last words of an address, as `.../photosynthesis-in-plants` gives "Photosynthesis in plants"; empty when its last part is an id. */
const nameFromLinkUrl = (url: string) => {
  const last = new URL(url).pathname.split('/').findLast(Boolean) ?? '';
  let words: string[];
  try {
    words = decodeURIComponent(last)
      .replace(/\.\w+$/, '')
      .split(/[-_+\s]+/)
      .filter(Boolean);
  } catch {
    return '';
  }
  if (words.length < 2 || words.some((word) => /\d/.test(word))) return '';
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

interface LinkPanelProps {
  uppy: CustomUppy;
  hasFiles: boolean;
  link: LinkSource | undefined;
  onClose: () => void;
}

/**
 * Adds a web page as a link where `link` takes it, or else the file the address points to. A page that gave no title
 * worth showing waits for a name, starting from the last words of its address.
 */
export function LinkPanel({ uppy, hasFiles, link, onClose }: LinkPanelProps) {
  const { t } = useTranslation();
  const isMobile = useBreakpointBelow('sm');
  const [address, setAddress] = useState('');
  const [name, setName] = useState('');
  const [unnamed, setUnnamed] = useState<LinkAttachment | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [pageUnread, setPageUnread] = useState(false);

  // Where pages become links, a page the card could not read is no file to add: Companion would import its HTML.
  const addFile = async (url: string) => {
    const fileId = await addLinkFile(uppy, url);
    if (!fileId) return;
    if (link && /html/i.test(uppy.getFile(fileId).type)) {
      uppy.removeFile(fileId);
      return setPageUnread(true);
    }
    setAddress('');
  };

  // The dialog closes when nothing else waits in its queue.
  const addLink = async (source: LinkSource, attachment: LinkAttachment) => {
    await source.add(attachment);
    setUnnamed(null);
    setAddress('');
    if (hasFiles) toaster.success(t('c:link_added'));
    else onClose();
  };

  // A page becomes a link, at once or once named; any other address adds its file. Uppy reports one it cannot fetch through its info messages.
  const addAddress = async (url: string) => {
    const page = link ? await link.read(url) : null;
    if (!link || !page) return addFile(url);
    if (page.name) return addLink(link, page);
    setName(nameFromLinkUrl(url) || linkHostname(url));
    setUnnamed(page);
  };

  // React passes a submit up to the dialog's opener: a form around an editor would save with it.
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setIsAdding(true);
    setPageUnread(false);
    const adding = link && unnamed ? addLink(link, { ...unnamed, name: name.trim() }) : addAddress(address.trim());
    await adding.catch(() => {});
    setIsAdding(false);
  };

  const addButton = (
    <Button type="submit" variant={hasFiles ? 'outline' : 'default'} loading={isAdding}>
      {t('c:add')}
    </Button>
  );
  const form = (
    <form className={cn('grid gap-2', hasFiles && 'bg-muted rounded-md p-3')} onSubmit={submit}>
      <div className="flex items-center gap-2">
        <Input
          type="url"
          required
          // A phone opens its keyboard once the field is tapped
          autoFocus={!isMobile}
          aria-label={t('c:link')}
          aria-invalid={pageUnread || undefined}
          placeholder={t('c:placeholder.link')}
          value={address}
          onChange={(event) => {
            setAddress(event.target.value);
            setPageUnread(false);
            setUnnamed(null);
          }}
        />
        {!unnamed && addButton}
      </div>
      {pageUnread && (
        <p role="alert" className="text-destructive text-sm">
          {t('c:link_page_unread')}
        </p>
      )}
      {unnamed && (
        <>
          <p className="text-sm">{t(unnamed.linkCard.kind === 'signIn' ? 'c:link_sign_in' : 'c:link_unnamed')}</p>
          <div className="flex items-center gap-2">
            <Input
              required
              autoFocus={!isMobile}
              aria-label={t('c:name')}
              placeholder={t('c:placeholder.link_name')}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            {addButton}
          </div>
        </>
      )}
    </form>
  );

  if (hasFiles) return form;
  return (
    <SourceStage icon={LinkIcon} controls={form}>
      <div className="grid gap-1">
        <p className="text-sm font-medium">{t(link ? 'c:add_link' : 'c:add_from_web')}</p>
        <p className="text-muted-foreground text-sm">{t(link ? 'c:add_link.text' : 'c:add_from_web.text')}</p>
      </div>
    </SourceStage>
  );
}
