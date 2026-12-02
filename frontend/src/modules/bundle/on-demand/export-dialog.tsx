import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { TFunction } from 'i18next';
import { CircleCheckIcon, DownloadIcon, InfoIcon, LoaderCircleIcon, TriangleAlertIcon, WifiOffIcon } from 'lucide-react';
import { type ReactNode, type Ref, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Bundle } from 'sdk';
import { zCreateBundleBody } from 'sdk/zod.gen';
import { appConfig, isSwitchOn } from 'shared';
import { useBeforeUnload } from '~/hooks/use-before-unload';
import { useOnlineManager } from '~/hooks/use-online-manager';
import type { TKey } from '~/lib/i18n-locales';
import { bundlesPageRoute } from '~/modules/bundle/bundles-page-route';
import {
  type ExportLevel,
  exportLevels,
  exportName,
  levelOptions,
  progressValue,
  type RunState,
  runFailedState,
  runStateOf,
} from '~/modules/bundle/on-demand/export-run-state';
import { runExport } from '~/modules/bundle/on-demand/run-export';
import { useRefreshBuilding } from '~/modules/bundle/on-demand/use-refresh-building';
import { exportDialogId } from '~/modules/bundle/open-export-dialog';
import { bundlesCanonicalOptions } from '~/modules/bundle/query';
import type { ExportDefinition, ExportGaps, ExportProgress, ExportRefusal } from '~/modules/bundle/types';
import { dialoger } from '~/modules/common/dialoger/use-dialoger';
import { useCan } from '~/modules/entities/use-can';
import type { EntityRoute } from '~/modules/navigation/types';
import { Alert, AlertDescription } from '~/modules/ui/alert';
import { Button, buttonVariants } from '~/modules/ui/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '~/modules/ui/input-group';
import { Label } from '~/modules/ui/label';
import { Progress } from '~/modules/ui/progress';
import { RadioGroup, RadioGroupItem } from '~/modules/ui/radio-group';
import { cn } from '~/utils/cn';

/** Server refusals of a request whose caps the export passed: a size the server reckons from the files' own rows. */
const tooLargeDetails = new Set(['volume_too_large', 'params_too_large']);

function refusalText(refusal: ExportRefusal, t: TFunction): string {
  const path = 'path' in refusal ? refusal.path : undefined;
  if (refusal.source === 'server') {
    switch (refusal.reason) {
      case 'bundle_limit_reached':
        return t('error:bundle_limit_reached.text');
      case 'quota':
        return t('c:export.refused.quota.text');
      case 'bundle_state':
        return t('error:bundle_state.text');
      case 'bundle_unavailable':
        return t('error:bundle_unavailable.text');
      case 'packer_unavailable':
        return t('c:export.refused.packer_unavailable.text');
      case 'file_unreadable':
        return t('c:export.refused.file_unreadable.text');
      case 'rate_limited':
        return t('c:export.refused.rate_limited.text');
      case 'invalid_request':
        return t(refusal.detail && tooLargeDetails.has(refusal.detail) ? 'c:export.refused.too_large.text' : 'c:export.refused.invalid.text');
    }
  }
  switch (refusal.reason) {
    case 'too_many_volumes':
    case 'text_too_large':
      return t('c:export.refused.too_large.text');
    case 'too_many_text_entries':
    case 'too_many_entries':
      return t('c:export.refused.too_many_documents.text');
    case 'file_too_large':
      return t('c:export.refused.file_too_large.text', { path });
    case 'too_large':
      return t('c:export.refused.browser_memory.text');
    default:
      return t('c:export.refused.invalid.text');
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
    default:
      return t('c:export.progress.planning');
  }
}

const close = () => dialoger.getState().remove(exportDialogId);

function DialogButtons({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap [&>*]:max-sm:w-full">{children}</div>;
}

function useFilesOff(organizationId: string): TKey | null {
  const can = useCan();
  if (!appConfig.has.uploads || !isSwitchOn({ product: 'bundle' })) return 'c:export.files_unavailable.text';
  if (!can('create', 'bundle', { id: organizationId, entityType: 'organization' })) return 'c:export.files_not_allowed.text';
  return null;
}

/** The export dialog: what to include and a name, the run and how it ended; a running export is not dismissed without asking. */
export function ExportDialog({ definition }: { definition: ExportDefinition }) {
  const isOnline = useOnlineManager();
  const filesOff = useFilesOff(definition.scope.organizationId);

  const [name, setName] = useState(definition.name);
  const [chosenLevel, setLevel] = useState<ExportLevel>('documents');
  const [run, setRun] = useState<RunState>({ status: 'idle' });
  const [confirmingStop, setConfirmingStop] = useState(false);
  const running = run.status === 'running';
  const level = chosenLevel === 'files' && filesOff ? 'documents' : chosenLevel;

  const controllerRef = useRef<AbortController | null>(null);
  const runningRef = useRef(false);
  const focusRef = useRef<HTMLElement | null>(null);
  const shownRef = useRef(false);
  const setFocusTarget = (element: HTMLElement | null) => {
    focusRef.current = element;
  };

  useBeforeUnload(running);

  // A dismissal while it runs asks first: closing stops the export, which deletes a stored one it began
  useEffect(() => {
    dialoger.getState().update(exportDialogId, {
      keepOpen: () => {
        if (!runningRef.current) return false;
        setConfirmingStop(true);
        return true;
      },
    });
    return () => controllerRef.current?.abort();
  }, []);

  useEffect(() => {
    runningRef.current = running;
  }, [running]);

  // A new view takes focus at its first line, the dialog's first view excepted
  useEffect(() => {
    if (shownRef.current) focusRef.current?.focus();
    shownRef.current = true;
  }, [run.status, confirmingStop]);

  const start = (zipName: string) => {
    const controller = new AbortController();
    controllerRef.current = controller;
    setConfirmingStop(false);
    setRun({ status: 'running', progress: null });
    // Called in the click's own task: an export without files opens the save picker first
    runExport(
      { ...definition, name: zipName },
      { ...levelOptions(level), signal: controller.signal, onProgress: (progress) => setRun({ status: 'running', progress }) },
    ).then(
      (outcome) => setRun(runStateOf(outcome)),
      () => setRun(runFailedState(controller.signal.aborted)),
    );
  };

  const stopAndClose = () => {
    runningRef.current = false;
    controllerRef.current?.abort();
    close();
  };

  if (running && confirmingStop)
    return <ExportConfirmStop focusRef={setFocusTarget} onStop={stopAndClose} onContinue={() => setConfirmingStop(false)} />;
  if (run.status === 'running')
    return <ExportRunning progress={run.progress} focusRef={setFocusTarget} onCancel={() => controllerRef.current?.abort()} />;
  if (run.status === 'saved') return <ExportSaved gaps={run} focusRef={setFocusTarget} />;
  if (run.status === 'handed_over') return <ExportHandedOver definition={definition} bundleId={run.bundleId} gaps={run} focusRef={setFocusTarget} />;

  return (
    <ExportForm
      level={level}
      onLevelChange={setLevel}
      filesOff={filesOff}
      name={name}
      onNameChange={setName}
      isOnline={isOnline}
      alert={run.refusal ? { refusal: run.refusal } : run.stopped ? { stopped: true } : undefined}
      focusRef={setFocusTarget}
      onExport={start}
    />
  );
}

interface ExportFormProps {
  level: ExportLevel;
  onLevelChange: (level: ExportLevel) => void;
  filesOff: TKey | null;
  name: string;
  onNameChange: (name: string) => void;
  isOnline: boolean;
  alert?: { refusal: ExportRefusal } | { stopped: true };
  focusRef?: Ref<HTMLDivElement>;
  /** Receives the name without the `.zip` the field shows beside it. */
  onExport: (name: string) => void;
}

/** The dialog at rest: what to include, the zip's name and the button that starts it, under the alert of a run that came back. */
export function ExportForm({ level, onLevelChange, filesOff, name, onNameChange, isOnline, alert, focusRef, onExport }: ExportFormProps) {
  const { t } = useTranslation();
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
          <AlertDescription ref={focusRef} tabIndex={-1} className="outline-none">
            {'refusal' in alert ? refusalText(alert.refusal, t) : t('c:export.stopped.text')}
          </AlertDescription>
        </Alert>
      )}

      <fieldset className="m-0 min-w-0 border-0 p-0">
        <legend id={legendId} className="text-sm font-medium">
          {t('c:export.level')}
        </legend>
        <RadioGroup value={level} onValueChange={(value: ExportLevel) => onLevelChange(value)} aria-labelledby={legendId} className="mt-2 gap-3">
          {exportLevels.map((option) => {
            const disabled = option === 'files' && !!filesOff;
            const titleId = `${fieldId}-${option}-title`;
            const hintId = `${fieldId}-${option}-hint`;
            const hint = disabled && filesOff ? t(filesOff) : t(`c:export.level.${option}.text`, { days });
            return (
              <Label
                key={option}
                htmlFor={`${fieldId}-${option}`}
                className={cn('items-start gap-3 leading-normal font-normal', disabled ? 'cursor-not-allowed' : 'cursor-pointer')}
              >
                {/* Named by its title alone: the label around it holds the hint too, which is its description */}
                <RadioGroupItem
                  id={`${fieldId}-${option}`}
                  value={option}
                  disabled={disabled}
                  aria-labelledby={titleId}
                  aria-describedby={hintId}
                  className="mt-0.5"
                />
                <span className="flex flex-col">
                  <span id={titleId} className={cn('font-medium', disabled && 'text-muted-foreground')}>
                    {t(`c:export.level.${option}`)}
                  </span>
                  <span id={hintId} className="text-muted-foreground">
                    {hint}
                  </span>
                </span>
              </Label>
            );
          })}
        </RadioGroup>
      </fieldset>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${fieldId}-name`}>{t('c:name')}</Label>
        <InputGroup>
          <InputGroupInput
            id={`${fieldId}-name`}
            value={name}
            maxLength={255}
            aria-invalid={!nameValid || undefined}
            aria-describedby={nameValid ? undefined : nameErrorId}
            onChange={(event) => onNameChange(event.target.value)}
          />
          <InputGroupAddon align="inline-end" aria-hidden="true" className="font-normal">
            .zip
          </InputGroupAddon>
        </InputGroup>
        {!nameValid && (
          <p id={nameErrorId} className="text-destructive text-sm">
            {t('c:export.name_invalid.text')}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-3">
        {!isOnline && (
          <p id={offlineId} className="flex items-center gap-2 text-sm">
            <WifiOffIcon className="size-4 shrink-0" />
            {t('c:export.offline.text')}
          </p>
        )}
        <div>
          <Button
            className="max-sm:w-full"
            onClick={() => onExport(zipName)}
            disabled={!isOnline || !nameValid}
            aria-describedby={isOnline ? undefined : offlineId}
          >
            <DownloadIcon />
            {t('c:export')}
          </Button>
        </div>
      </div>
    </div>
  );
}

interface FocusProps {
  focusRef?: Ref<HTMLParagraphElement>;
}

/** A run: one line of what it does, a bar, and the button that stops it. */
export function ExportRunning({ progress, focusRef, onCancel }: FocusProps & { progress: ExportProgress | null; onCancel: () => void }) {
  const { t } = useTranslation();
  const phase = phaseText(progress, t);
  return (
    <div className="flex flex-col gap-4">
      <p ref={focusRef} tabIndex={-1} className="text-sm outline-none">
        {progressText(progress, t)}
      </p>
      <p className="sr-only" aria-live="polite">
        {phase}
      </p>
      <Progress value={progressValue(progress)} aria-label={phase} />
      <DialogButtons>
        <Button variant="secondary" onClick={onCancel}>
          {t('c:cancel')}
        </Button>
      </DialogButtons>
    </div>
  );
}

/** Asked when the dialog is closed during a run: stopping keeps nothing of it. */
export function ExportConfirmStop({ focusRef, onStop, onContinue }: FocusProps & { onStop: () => void; onContinue: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-4">
      <p ref={focusRef} tabIndex={-1} className="text-sm outline-none">
        {t('c:export.confirm_stop.text')}
      </p>
      <DialogButtons>
        <Button variant="destructive" onClick={onStop}>
          {t('c:export.stop')}
        </Button>
        <Button variant="secondary" onClick={onContinue}>
          {t('c:export.keep_exporting')}
        </Button>
      </DialogButtons>
    </div>
  );
}

function Outcome({ icon, text, gaps, focusRef, live }: FocusProps & { icon: ReactNode; text: string; gaps?: ExportGaps; live?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p ref={focusRef} tabIndex={-1} className="flex items-center gap-2 outline-none" aria-live={live ? 'polite' : undefined}>
        {icon}
        {text}
      </p>
      {!!gaps?.filesLeftOut && <p className="text-muted-foreground pl-6">{t('c:export.files_left_out.text', { count: gaps.filesLeftOut })}</p>}
      {!!gaps?.failedRows && <p className="text-muted-foreground pl-6">{t('c:export.rows_failed.text', { count: gaps.failedRows })}</p>}
    </div>
  );
}

export function ExportSaved({ gaps, focusRef }: FocusProps & { gaps: ExportGaps }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-4">
      <Outcome icon={<CircleCheckIcon className="text-success size-4 shrink-0" />} text={t('c:export.saved.text')} gaps={gaps} focusRef={focusRef} />
      <DialogButtons>
        <Button onClick={close}>{t('c:close')}</Button>
      </DialogButtons>
    </div>
  );
}

interface HandedOverProps extends FocusProps {
  definition: ExportDefinition;
  bundleId: string;
  gaps: ExportGaps;
}

function ExportHandedOver({ definition, bundleId, gaps, focusRef }: HandedOverProps) {
  const { tenantId, organizationId } = definition.scope;
  const { data: bundle, isPending } = useQuery({
    ...bundlesCanonicalOptions({ tenantId, organizationId }),
    select: ({ results }) => results.find(({ id }) => id === bundleId),
  });
  useRefreshBuilding(bundle ? [bundle] : []);
  // Missing from a list read since, or no list at all: deleted elsewhere, or its read failed
  const status = bundle?.status ?? (isPending ? undefined : 'unlisted');
  return <ExportPacked status={status} route={bundlesPageRoute({ tenantId, organizationId })} gaps={gaps} focusRef={focusRef} />;
}

interface ExportPackedProps extends FocusProps {
  /** The stored export's status as the list last read it; undefined before the list is read. */
  status: Bundle['status'] | 'unlisted' | undefined;
  route: EntityRoute & { hash?: string };
  gaps: ExportGaps;
}

/** A stored export while the server packs it, then ready, failed or no longer listed: the way to the exports list leads once it is ready. */
export function ExportPacked({ status, route, gaps, focusRef }: ExportPackedProps) {
  const { t } = useTranslation();
  let icon = <LoaderCircleIcon className="text-info size-4 shrink-0 motion-safe:animate-spin" />;
  let text: string = t('c:export.handed_over.text');
  if (status === 'ready') {
    icon = <CircleCheckIcon className="text-success size-4 shrink-0" />;
    text = t('c:export.ready.text');
  } else if (status === 'failed') {
    icon = <TriangleAlertIcon className="text-destructive size-4 shrink-0" />;
    text = t('c:export.failed.text');
  } else if (status === 'unlisted') {
    icon = <InfoIcon className="text-muted-foreground size-4 shrink-0" />;
    text = t('c:export.unlisted.text');
  }
  return (
    <div className="flex flex-col gap-4">
      <Outcome icon={icon} text={text} gaps={gaps} focusRef={focusRef} live />
      <DialogButtons>
        {status !== 'unlisted' && (
          <Link {...route} onClick={close} className={buttonVariants({ variant: status === 'ready' ? 'default' : 'secondary' })}>
            {t('c:export.go_to_exports')}
          </Link>
        )}
        <Button variant={status === 'unlisted' ? 'default' : 'ghost'} onClick={close}>
          {t('c:close')}
        </Button>
      </DialogButtons>
    </div>
  );
}
