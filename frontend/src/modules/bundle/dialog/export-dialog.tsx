// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { TFunction } from 'i18next';
import { CircleCheckIcon, InfoIcon, LoaderCircleIcon, PackageIcon, TriangleAlertIcon } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Bundle } from 'sdk';
import { zCreateBundleBody } from 'sdk/zod.gen';
import { appConfig, isSwitchOn } from 'shared';
import { unhandled } from 'shared/utils/unhandled';
import { useBeforeUnload } from '~/hooks/use-before-unload';
import { useOnlineManager } from '~/hooks/use-online-manager';
import type { TKey } from '~/lib/i18n-locales';
import { bundlesPageRoute } from '~/modules/bundle/bundles-page-route';
import { exportDialogId } from '~/modules/bundle/dialog/open-export-dialog';
import { exportLevels, runExport } from '~/modules/bundle/dialog/run-export';
import { useRefreshBuilding } from '~/modules/bundle/hooks/use-refresh-building';
import { bundlesCanonicalOptions } from '~/modules/bundle/query';
import type { ExportDefinition, ExportGaps, ExportLevel, ExportOutcome, ExportProgress, ExportRejection } from '~/modules/bundle/types';
import { ConfirmForm } from '~/modules/common/confirm/confirm-form';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { FormActions } from '~/modules/common/form-fields/form-actions';
import { OfflineNote } from '~/modules/common/offline-note';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { toastOffline } from '~/modules/common/toaster/toaster';
import type { EntityRoute } from '~/modules/entities/channel-route';
import { useCan } from '~/modules/entities/use-can';
import { Alert, AlertDescription } from '~/modules/ui/alert';
import { Button } from '~/modules/ui/button';
import { FieldContent, FieldDescription, FieldError, FieldLabel, FieldLayout, FieldLegend, FieldSet, FieldTitle } from '~/modules/ui/field';
import { InputGroup, InputGroupAddon, InputGroupInput } from '~/modules/ui/input-group';
import { Label } from '~/modules/ui/label';
import { Progress } from '~/modules/ui/progress';
import { RadioGroup, RadioGroupItem } from '~/modules/ui/radio-group';
import { cn } from '~/utils/cn';

/** A closed save picker and a run the user cancelled show the form as it was. */
type RunState = { kind: 'idle' } | { kind: 'running'; progress: ExportProgress | null } | { kind: 'stopped' } | ExportOutcome;

/** Strips a typed `.zip`: the zip adds its own. */
const exportName = (typed: string) =>
  typed
    .trim()
    .replace(/(\.zip)+$/i, '')
    .trimEnd();

/** How far a run is, in percent; null while it reads or plans, which no count measures. */
const progressValue = (progress: ExportProgress | null) =>
  progress && (progress.phase === 'zipping' || progress.phase === 'uploading') ? (progress.done / Math.max(progress.total, 1)) * 100 : null;

export function ExportDialog({ definition }: { definition: ExportDefinition }) {
  const overlay = useOverlayClose();
  const filesOff = useFilesOff(definition.scope.organizationId);

  const [name, setName] = useState(definition.name);
  const [chosenLevel, setLevel] = useState<ExportLevel>('documents');
  const [run, setRun] = useState<RunState>({ kind: 'idle' });
  const [confirmingStop, setConfirmingStop] = useState(false);
  const running = run.kind === 'running';
  const level = chosenLevel === 'files' && filesOff ? 'documents' : chosenLevel;

  const controllerRef = useRef<AbortController | null>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const shownRef = useRef(false);

  useBeforeUnload(running);

  // A dismissal during a run asks first: closing stops the export and deletes a stored export it began
  useEffect(() => {
    const keepOpen = running
      ? () => {
          setConfirmingStop(true);
          return true;
        }
      : undefined;
    dialoger.getState().update(exportDialogId, { keepOpen });
  }, [running]);

  useEffect(() => () => controllerRef.current?.abort(), []);

  // A new view takes focus at its lead line, the dialog's first view excepted
  useEffect(() => {
    if (shownRef.current) viewRef.current?.querySelector<HTMLElement>('[data-view-lead]')?.focus();
    shownRef.current = true;
  }, [run.kind, confirmingStop]);

  const start = (zipName: string) => {
    const controller = new AbortController();
    controllerRef.current = controller;
    setConfirmingStop(false);
    setRun({ kind: 'running', progress: null });
    runExport(
      { ...definition, name: zipName },
      { level, signal: controller.signal, onProgress: (progress) => setRun({ kind: 'running', progress }) },
    ).then(setRun, () => setRun(controller.signal.aborted ? { kind: 'idle' } : { kind: 'stopped' }));
  };

  const stopAndClose = () => {
    controllerRef.current?.abort();
    overlay?.close();
  };

  let view: ReactNode;
  if (running && confirmingStop) view = <ExportConfirmStop onStop={stopAndClose} onContinue={() => setConfirmingStop(false)} />;
  else if (run.kind === 'running') view = <ExportRunning progress={run.progress} onCancel={() => controllerRef.current?.abort()} />;
  else if (run.kind === 'saved') view = <ExportSaved gaps={run} />;
  else if (run.kind === 'handed_over') view = <ExportHandedOver definition={definition} bundleId={run.bundle.id} gaps={run} />;
  else
    view = (
      <ExportForm
        level={level}
        onLevelChange={setLevel}
        filesOff={filesOff}
        name={name}
        onNameChange={setName}
        alert={run.kind === 'rejected' ? { rejection: run.rejection } : run.kind === 'stopped' ? { stopped: true } : undefined}
        onExport={start}
      />
    );

  return (
    <div ref={viewRef} className="contents">
      {view}
    </div>
  );
}

function useFilesOff(organizationId: string): TKey | null {
  const can = useCan();
  if (!appConfig.has.uploads || !isSwitchOn({ product: 'bundle' })) return 'c:export.files_unavailable.text';
  if (!can('create', 'bundle', { id: organizationId, entityType: 'organization' })) return 'c:export.files_not_allowed.text';
  return null;
}

interface ExportFormProps {
  level: ExportLevel;
  onLevelChange: (level: ExportLevel) => void;
  filesOff: TKey | null;
  name: string;
  onNameChange: (name: string) => void;
  alert?: { rejection: ExportRejection } | { stopped: true };
  /** Receives the name without the `.zip` the field shows beside it. */
  onExport: (name: string) => void;
}

export function ExportForm({ level, onLevelChange, filesOff, name, onNameChange, alert, onExport }: ExportFormProps) {
  const { t } = useTranslation();
  const isOnline = useOnlineManager();
  const fieldId = useId();
  const zipName = exportName(name);
  const nameValid = zCreateBundleBody.shape.name.safeParse(zipName).success;
  const days = appConfig.retention.bundleDaysAfterReady;

  const legendId = `${fieldId}-level`;
  const nameErrorId = `${fieldId}-name-error`;
  const offlineId = `${fieldId}-offline`;

  return (
    <div className="flex flex-col gap-5">
      {alert && (
        <Alert variant="destructive">
          <TriangleAlertIcon />
          <AlertDescription data-view-lead tabIndex={-1} className="outline-none">
            {'rejection' in alert ? rejectionText(alert.rejection, t) : t('c:export.stopped.text')}
          </AlertDescription>
        </Alert>
      )}

      <FieldSet>
        <FieldLegend id={legendId}>{t('c:include')}</FieldLegend>
        <RadioGroup value={level} onValueChange={(value: ExportLevel) => onLevelChange(value)} aria-labelledby={legendId}>
          {exportLevels.map((option) => {
            const disabled = option === 'files' && !!filesOff;
            const titleId = `${fieldId}-${option}-title`;
            const hintId = `${fieldId}-${option}-hint`;
            const hint = disabled && filesOff ? t(filesOff) : t(`c:export.level.${option}.text`, { days });
            return (
              <FieldLabel key={option} htmlFor={`${fieldId}-${option}`} className={disabled ? 'cursor-not-allowed' : 'cursor-pointer'}>
                <FieldLayout>
                  {/* Labelled by the title alone: the hint in the wrapping label is the item's description */}
                  <RadioGroupItem
                    id={`${fieldId}-${option}`}
                    value={option}
                    disabled={disabled}
                    aria-labelledby={titleId}
                    aria-describedby={hintId}
                  />
                  <FieldContent>
                    <FieldTitle id={titleId} className={cn(disabled && 'text-muted-foreground')}>
                      {t(`c:export.level.${option}`)}
                    </FieldTitle>
                    <FieldDescription id={hintId}>{hint}</FieldDescription>
                  </FieldContent>
                </FieldLayout>
              </FieldLabel>
            );
          })}
        </RadioGroup>
      </FieldSet>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${fieldId}-name`}>{t('c:name')}</Label>
        <InputGroup>
          <InputGroupInput
            id={`${fieldId}-name`}
            value={name}
            maxLength={zCreateBundleBody.shape.name.maxLength ?? undefined}
            aria-invalid={!nameValid || undefined}
            aria-describedby={nameValid ? undefined : nameErrorId}
            onChange={(event) => onNameChange(event.target.value)}
          />
          <InputGroupAddon align="inline-end" aria-hidden="true" className="font-normal">
            .zip
          </InputGroupAddon>
        </InputGroup>
        {!nameValid && <FieldError id={nameErrorId}>{t('c:export.name_invalid.text')}</FieldError>}
      </div>

      <div className="flex flex-col gap-3">
        <OfflineNote id={offlineId}>{t('c:offline.export')}</OfflineNote>
        <div>
          <Button
            className="max-sm:w-full"
            onClick={() => (isOnline ? onExport(zipName) : toastOffline('c:offline.export'))}
            disabled={!nameValid}
            aria-describedby={isOnline ? undefined : offlineId}
          >
            <PackageIcon />
            {t('c:export')}
          </Button>
        </div>
      </div>
    </div>
  );
}

function rejectionText(rejection: ExportRejection, t: TFunction): string {
  if (rejection.source === 'server') {
    switch (rejection.reason) {
      case 'bundle_limit_reached':
        return t('error:bundle_limit_reached.text');
      case 'quota':
        return t('c:export.rejected.quota.text');
      case 'bundle_status':
        return t('error:bundle_status.text');
      case 'bundle_unavailable':
        return t('error:bundle_unavailable.text');
      case 'packer_unavailable':
        return t('c:export.rejected.packer_unavailable.text');
      case 'file_unreadable':
        return t('c:export.rejected.file_unreadable.text');
      case 'rate_limited':
        return t('c:export.rejected.rate_limited.text');
      case 'too_large':
        return t('c:export.rejected.too_large.text');
      case 'invalid_request':
        return t('c:export.rejected.invalid.text');
      default:
        return unhandled(rejection);
    }
  }
  switch (rejection.reason) {
    case 'too_many_volumes':
    case 'text_too_large':
      return t('c:export.rejected.too_large.text');
    case 'too_many_text_entries':
    case 'too_many_entries':
      return t('c:export.rejected.too_many_documents.text');
    case 'file_too_large':
      return t('c:export.rejected.file_too_large.text', { path: rejection.path });
    case 'too_large':
      return t('c:export.rejected.browser_memory.text');
    case 'invalid_size':
    case 'duplicate_path':
    case 'unsafe_path':
    case 'file_entry':
      return t('c:export.rejected.invalid.text');
    default:
      return unhandled(rejection);
  }
}

export function ExportRunning({ progress, onCancel }: { progress: ExportProgress | null; onCancel: () => void }) {
  const { t } = useTranslation();
  const phase = phaseText(progress, t);
  return (
    <div className="flex flex-col gap-4">
      <p data-view-lead tabIndex={-1} className="text-sm outline-none">
        {progressText(progress, t)}
      </p>
      <p className="sr-only" aria-live="polite">
        {phase}
      </p>
      <Progress value={progressValue(progress)} aria-label={phase} />
      <FormActions>
        <Button variant="secondary" onClick={onCancel}>
          {t('c:cancel')}
        </Button>
      </FormActions>
    </div>
  );
}

// Without counts: a screen reader hears a phase once, not every row or upload
function phaseText(progress: ExportProgress | null, t: TFunction): string {
  switch (progress?.phase) {
    case 'reading':
      return t('c:export.phase.reading', { resource: t(`c:${progress.entityType}_other`) });
    case 'zipping':
      return t('c:export.phase.zipping');
    case 'starting':
    case 'uploading':
      return t('c:export.phase.uploading', { volume: progress.volume, volumes: progress.volumes });
    case 'planning':
    case undefined:
      return t('c:export.progress.planning');
    default:
      return unhandled(progress);
  }
}

function progressText(progress: ExportProgress | null, t: TFunction): string {
  switch (progress?.phase) {
    case 'reading':
      return t('c:export.progress.reading', { resource: t(`c:${progress.entityType}_other`), count: progress.rows });
    case 'zipping':
      return t('c:export.progress.zipping', { done: progress.done, total: progress.total });
    case 'uploading':
      return t('c:export.progress.uploading', { volume: progress.volume, volumes: progress.volumes, done: progress.done, total: progress.total });
    default:
      return phaseText(progress, t);
  }
}

export function ExportConfirmStop({ onStop, onContinue }: { onStop: () => void; onContinue: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-4">
      <p data-view-lead tabIndex={-1} className="text-sm outline-none">
        {t('c:export.confirm_stop.text')}
      </p>
      <ConfirmForm
        variant="destructive"
        label={t('c:stop_resource', { resource: t('c:export') })}
        onConfirm={onStop}
        onCancel={onContinue}
        cancelLabel={t('c:continue')}
        allowOffline
      />
    </div>
  );
}

export function ExportSaved({ gaps }: { gaps: ExportGaps }) {
  const { t } = useTranslation();
  const overlay = useOverlayClose();
  return (
    <div className="flex flex-col gap-4">
      <Outcome icon={<CircleCheckIcon className="text-success size-4 shrink-0" />} text={t('c:export.saved.text')} gaps={gaps} />
      <FormActions>
        <Button onClick={() => overlay?.close()}>{t('c:close')}</Button>
      </FormActions>
    </div>
  );
}

interface OutcomeProps {
  icon: ReactNode;
  text: string;
  gaps?: ExportGaps;
  live?: boolean;
}

function Outcome({ icon, text, gaps, live }: OutcomeProps) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p data-view-lead tabIndex={-1} className="flex items-center gap-2 outline-none" aria-live={live ? 'polite' : undefined}>
        {icon}
        {text}
      </p>
      {!!gaps?.filesLeftOut && <p className="text-muted-foreground pl-6">{t('c:export.files_left_out.text', { count: gaps.filesLeftOut })}</p>}
      {!!gaps?.failedRows && <p className="text-muted-foreground pl-6">{t('c:export.rows_failed.text', { count: gaps.failedRows })}</p>}
    </div>
  );
}

interface HandedOverProps {
  definition: ExportDefinition;
  bundleId: string;
  gaps: ExportGaps;
}

function ExportHandedOver({ definition, bundleId, gaps }: HandedOverProps) {
  const { organizationId } = definition.scope;
  const { data: bundle, isPending } = useQuery({
    ...bundlesCanonicalOptions({ organizationId }),
    select: ({ results }) => results.find(({ id }) => id === bundleId),
  });
  useRefreshBuilding(bundle ? [bundle] : []);
  // Not in the list, or no list: the export was deleted elsewhere, or the list fetch failed
  const status = bundle?.status ?? (isPending ? undefined : 'unlisted');
  return <ExportPacked status={status} route={bundlesPageRoute({ organizationId })} gaps={gaps} />;
}

interface ExportPackedProps {
  /** The stored export's status as the list last read it; undefined before the list is read. */
  status: Bundle['status'] | 'unlisted' | undefined;
  route: EntityRoute & { hash?: string };
  gaps: ExportGaps;
}

const packedOutcomes = {
  building: { icon: <LoaderCircleIcon className="text-info size-4 shrink-0 motion-safe:animate-spin" />, text: 'c:export.handed_over.text' },
  ready: { icon: <CircleCheckIcon className="text-success size-4 shrink-0" />, text: 'c:export.ready.text' },
  failed: { icon: <TriangleAlertIcon className="text-destructive size-4 shrink-0" />, text: 'c:export.failed.text' },
  unlisted: { icon: <InfoIcon className="text-muted-foreground size-4 shrink-0" />, text: 'c:export.unlisted.text' },
} as const satisfies Record<NonNullable<ExportPackedProps['status']>, { icon: ReactNode; text: TKey }>;

export function ExportPacked({ status, route, gaps }: ExportPackedProps) {
  const { t } = useTranslation();
  const overlay = useOverlayClose();
  const { icon, text } = packedOutcomes[status ?? 'building'];
  return (
    <div className="flex flex-col gap-4">
      <Outcome icon={icon} text={t(text)} gaps={gaps} live />
      <FormActions>
        {status !== 'unlisted' && (
          <Button variant={status === 'ready' ? 'default' : 'secondary'} onClick={() => overlay?.close()} render={<Link {...route} />}>
            {t('c:go_to_resource', { resource: t('c:bundle', { count: 2 }) })}
          </Button>
        )}
        <Button variant={status === 'unlisted' ? 'default' : 'ghost'} onClick={() => overlay?.close()}>
          {t('c:close')}
        </Button>
      </FormActions>
    </div>
  );
}
