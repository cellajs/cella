// review:unreviewed

import { useSuspenseQuery } from '@tanstack/react-query';
import { ChevronsDownUpIcon, ChevronsUpDownIcon, CopyIcon, DownloadIcon, ExternalLinkIcon } from 'lucide-react';
import { type MouseEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CopiedIcon } from '~/modules/common/copied-icon';
import { SearchField } from '~/modules/common/search/search-field';
import { Spinner } from '~/modules/common/spinner';
import { toaster } from '~/modules/common/toaster/toaster';
import { TooltipButton } from '~/modules/common/tooltip-button';
import { useCopyToClipboard } from '~/modules/common/use-copy-to-clipboard';
import { useDownloader } from '~/modules/common/use-downloader';
import { FindSteps, stepOnEnter, useMatchSteps } from '~/modules/docs/find-steps';
import { JsonViewer } from '~/modules/docs/json-viewer/json-viewer';
import { type JsonPath, matchRowPaths } from '~/modules/docs/json-viewer/utils';
import { openApiSpecQueryOptions, openApiUrl } from '~/modules/docs/query';
import { Button } from '~/modules/ui/button';
import { ButtonGroup } from '~/modules/ui/button-group';

/** In the viewer's `spec` mode, a click on a `$ref` scrolls to its target. */
export function OpenApiSpecViewer() {
  const { t } = useTranslation();

  const [searchText, setSearchText] = useState('');
  const [isExpanded, setIsExpanded] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const [searchMatchPath, setSearchMatchPath] = useState<JsonPath | null>(null);

  const { data } = useSuspenseQuery(openApiSpecQueryOptions);

  const matchPaths = matchRowPaths(data, searchText);
  const steps = useMatchSteps(matchPaths, setSearchMatchPath);

  const handleSearchChange = (newSearch: string) => {
    setSearchText(newSearch);
    setSearchMatchPath(null);
  };

  return (
    <>
      <JsonActions data={data} className="mb-2 w-full *:flex-1 sm:hidden" />

      <div className="bg-background sticky top-0 z-10 -mt-2 mb-2 flex items-center gap-2 py-2 max-sm:flex-col">
        <SearchField id="openapi-search" label={t('c:search')} value={searchText} onSearch={handleSearchChange} onKeyDown={stepOnEnter(steps)}>
          <FindSteps steps={steps} />
        </SearchField>

        <Button
          variant="outline"
          className="max-sm:hidden"
          // The tree's node toggles are named "Expand" too
          aria-label={isExpanded ? undefined : t('c:expand_all')}
          onClick={() => {
            // Reset to default state by forcing re-mount
            if (isExpanded) setResetKey((prev) => prev + 1);
            setIsExpanded((value) => !value);
          }}
        >
          {isExpanded ? <ChevronsDownUpIcon /> : <ChevronsUpDownIcon />}
          <span>{isExpanded ? t('c:reset') : t('c:expand')}</span>
        </Button>

        <JsonActions data={data} className="max-sm:hidden" />
      </div>

      <div className="bg-muted/30 overflow-x-auto rounded-lg p-4">
        <JsonViewer
          key={resetKey}
          value={data}
          openapi={{ mode: 'spec' }}
          enableClipboard
          searchText={searchText}
          showKeyQuotes={false}
          expandAll={isExpanded}
          searchMatchPath={searchMatchPath}
        />
      </div>
    </>
  );
}

interface JsonActionsProps {
  /** Copied as JSON. */
  data: unknown;
  className?: string;
}

function JsonActions({ data, className }: JsonActionsProps) {
  const { t } = useTranslation();

  const { copyToClipboard, copied } = useCopyToClipboard();
  const { download, isInProgress } = useDownloader();

  const handleCopy = ({ currentTarget }: MouseEvent) => {
    void copyToClipboard(JSON.stringify(data, null, 2), currentTarget);
    toaster.success(t('c:success.copy_resource', { resource: t('c:docs.openapi_json') }));
  };

  const handleOpen = () => window.open(openApiUrl, '_blank', 'noopener,noreferrer');

  return (
    <ButtonGroup className={className}>
      <TooltipButton toolTipContent={t('c:open_in_new_tab')}>
        <Button variant="outline" className="flex-none" aria-label={t('c:open_in_new_tab')} onClick={handleOpen}>
          <ExternalLinkIcon />
          <span className="max-lg:hidden">{t('c:open')}</span>
        </Button>
      </TooltipButton>
      <TooltipButton toolTipContent={t('c:copy_resource', { resource: t('c:json') })}>
        <Button variant="outline" aria-label={t('c:copy_resource', { resource: t('c:json') })} onClick={handleCopy}>
          <CopiedIcon copied={copied} icon={CopyIcon} />
          <span className="max-lg:hidden">{t('c:copy')}</span>
        </Button>
      </TooltipButton>
      <TooltipButton toolTipContent={t('c:download_resource', { resource: t('c:json') })}>
        <Button
          variant="outline"
          className="flex-none"
          aria-label={t('c:download_resource', { resource: t('c:json') })}
          disabled={isInProgress}
          onClick={() => download(openApiUrl, 'openapi.json')}
        >
          {isInProgress ? <Spinner size="sm" noDelay /> : <DownloadIcon />}
          <span className="max-lg:hidden">{t('c:download')}</span>
        </Button>
      </TooltipButton>
    </ButtonGroup>
  );
}
