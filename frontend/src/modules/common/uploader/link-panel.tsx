// review status:unreviewed

import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addLinkFile } from '~/modules/common/uploader/helpers/uppy-helpers';
import type { CustomUppy } from '~/modules/common/uploader/types';
import { BackButton } from '~/modules/common/uploader/upload-sources';
import { Button } from '~/modules/ui/button';
import { Input } from '~/modules/ui/input';

/** Adds a file from a link; the upload panel leaves this view once the file is in. */
export function LinkPanel({ uppy, onBack }: { uppy: CustomUppy; onBack: () => void }) {
  const { t } = useTranslation();
  const [link, setLink] = useState('');
  const [isAdding, setIsAdding] = useState(false);

  // Uppy reports a link it cannot fetch through its info messages
  const add = async (event: FormEvent) => {
    event.preventDefault();
    setIsAdding(true);
    await addLinkFile(uppy, link.trim());
    setIsAdding(false);
  };

  return (
    <form className="grid gap-4" onSubmit={add}>
      <BackButton onBack={onBack} />
      <div className="flex gap-2">
        <Input
          type="url"
          required
          autoFocus
          aria-label={t('c:link')}
          placeholder={t('c:placeholder.link')}
          value={link}
          onChange={(event) => setLink(event.target.value)}
        />
        <Button type="submit" loading={isAdding}>
          {t('c:add')}
        </Button>
      </div>
    </form>
  );
}
