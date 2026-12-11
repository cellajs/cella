// review status:unreviewed

import { getRouteApi } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { FileKindName } from 'shared/file-kind';
import { fileKindView } from '~/modules/attachment/file-placeholder';
import { useUIStore } from '~/modules/ui/ui-store';

const thumbnailRoute = getRouteApi('/_public/thumbnail');

/** The app's link preview, or with `file` a file kind's. */
export function ThumbnailPage() {
  const file = thumbnailRoute.useSearch({ select: (search) => search.file });
  return file ? <FileKindThumbnail kind={file} /> : <AppThumbnail />;
}

/** The link preview image `index.html` names; `pnpm cella shoot thumbnail` writes it to `thumbnail.jpg`. */
function AppThumbnail() {
  const { t } = useTranslation();
  const mode = useUIStore((state) => state.mode);

  return (
    <main className="rich-gradient bg-background relative isolate h-[630px] w-[1200px] overflow-hidden">
      {/* Inside the 60px margin every link preview keeps, at a size Slack's 360px-wide preview still reads */}
      <h1 className="font-heading text-foreground absolute inset-x-15 top-15.5 text-center text-[66px] leading-19 font-extrabold tracking-[-0.025em] text-balance">
        {t('c:tagline.text')}
      </h1>
      <div className="bg-background absolute top-63 left-30 h-135 w-240 overflow-hidden rounded-t-2xl border-4 border-b-0 border-zinc-400 shadow-[0_30px_80px_rgb(0_0_0/0.45)] dark:border-zinc-700">
        <img src={`/static/marketing/screenshots/readme-screenshot${mode === 'dark' ? '-dark' : ''}.webp`} alt="" className="block w-full" />
      </div>
    </main>
  );
}

/** A file share link's preview shows its kind, never the file; `pnpm cella shoot` writes one per kind. */
function FileKindThumbnail({ kind }: { kind: FileKindName }) {
  const { t } = useTranslation();
  const { icon: Icon, label } = fileKindView(kind);

  return (
    <main className="rich-gradient bg-background relative isolate flex h-[630px] w-[1200px] flex-col items-center justify-center gap-12 overflow-hidden">
      <div className="bg-card flex size-60 items-center justify-center rounded-[3rem] border-4 border-zinc-400 shadow-[0_30px_80px_rgb(0_0_0/0.45)] dark:border-zinc-700">
        <Icon className="text-foreground size-32" />
      </div>
      <p className="font-heading text-foreground text-[66px] leading-19 font-extrabold tracking-[-0.025em]">{t(label)}</p>
    </main>
  );
}
