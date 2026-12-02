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
import { type ExportLevel, exportLevels, runExport } from '~/modules/bundle/on-demand/run-export';
import { useRefreshBuilding } from '~/modules/bundle/on-demand/use-refresh-building';
import { exportDialogId } from '~/modules/bundle/open-export-dialog';
import { bundlesCanonicalOptions } from '~/modules/bundle/query';
import type { ExportDefinition, ExportGaps, ExportOutcome, ExportProgress, ExportRefusal } from '~/modules/bundle/types';
import { ConfirmForm } from '~/modules/common/confirm-form';
import { dialoger } from '~/modules/common/dialoger/use-dialoger';
import { FormActions } from '~/modules/common/form-fields/form-actions';
import { useCan } from '~/modules/entities/use-can';
import type { EntityRoute } from '~/modules/navigation/types';
import { Alert, AlertDescription } from '~/modules/ui/alert';
import { Button, buttonVariants } from '~/modules/ui/button';
import { FieldContent, FieldDescription, FieldError, FieldLabel, FieldLayout, FieldLegend, FieldSet, FieldTitle } from '~/modules/ui/field';
import { InputGroup, InputGroupAddon, InputGroupInput } from '~/modules/ui/input-group';
import { Label } from '~/modules/ui/label';
import { Progress } from '~/modules/ui/progress';
import { RadioGroup, RadioGroupItem } from '~/modules/ui/radio-group';
import { cn } from '~/utils/cn';

/** Where the dialog is: the form, a run, or how a run ended; a closed save picker and a run the user cancelled show the form as it was. */
type RunState = { kind: 'idle' } | { kind: 'running'; progress: ExportProgress | null } | { kind: 'stopped' } | ExportOutcome;

/** The zip's name as typed, without a `.zip` of its own: the zip adds one. */
const exportName = (typed: string) =>
  typed
    .trim()
    .replace(/(\.zip)+$/i, '')
    .trimEnd();

/** How far a run is, in percent; null while it reads or plans, which no count measures. */
const progressValue = (progress: ExportProgress | null) =>
  progress && (progress.phase === 'zipping' || progress.phase === 'uploading') ? (progress.done / Math.max(progress.total, 1)) * 100 : null;

function refusalText(refusal: ExportRefusal, t: TFunction): string {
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
      case 'too_large':
        return t('c:export.refused.too_large.text');
      case 'invalid_request':
        return t('c:export.refused.invalid.text');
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
      return t('c:export.refused.file_too_large.text', { path: refusal.path });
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
  const [run, setRun] = useState<RunState>({ kind: 'idle' });
  const [confirmingStop, setConfirmingStop] = useState(false);
  const running = run.kind === 'running';
  const level = chosenLevel === 'files' && filesOff ? 'documents' : chosenLevel;

  const controllerRef = useRef<AbortController | null>(null);
  const focusRef = useRef<HTMLElement | null>(null);
  const shownRef = useRef(false);
  const setFocusTarget = (element: HTMLElement | null) => {
    focusRef.current = element;
  };

  useBeforeUnload(running);

  // A dismissal while it runs asks first: closing stops the export, which deletes a stored one it began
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

  // A new view takes focus at its first line, the dialog's first view excepted
  useEffect(() => {
    if (shownRef.current) focusRef.current?.focus();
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
    close();
  };

  if (running && confirmingStop)
    return <ExportConfirmStop focusRef={setFocusTarget} onStop={stopAndClose} onContinue={() => setConfirmingStop(false)} />;
  if (run.kind === 'running')
    return <ExportRunning progress={run.progress} focusRef={setFocusTarget} onCancel={() => controllerRef.current?.abort()} />;
  if (run.kind === 'saved') return <ExportSaved gaps={run} focusRef={setFocusTarget} />;
  if (run.kind === 'handed_over') return <ExportHandedOver definition={definition} bundleId={run.bundle.id} gaps={run} focusRef={setFocusTarget} />;

  return (
    <ExportForm
      level={level}
      onLevelChange={setLevel}
      filesOff={filesOff}
      name={name}
      onNameChange={setName}
      isOnline={isOnline}
      alert={run.kind === 'refused' ? { refusal: run.refusal } : run.kind === 'stopped' ? { stopped: true } : undefined}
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

      <FieldSet>
        <FieldLegend id={legendId} variant="label">
          {t('c:export.level')}
        </FieldLegend>
        <RadioGroup value={level} onValueChange={(value: ExportLevel) => onLevelChange(value)} aria-labelledby={legendId}>
          {exportLevels.map((option) => {
            const disabled = option === 'files' && !!filesOff;
            const titleId = `${fieldId}-${option}-title`;
            const hintId = `${fieldId}-${option}-hint`;
            const hint = disabled && filesOff ? t(filesOff) : t(`c:export.level.${option}.text`, { days });
            return (
              <FieldLabel key={option} htmlFor={`${fieldId}-${option}`} className={disabled ? 'cursor-not-allowed' : 'cursor-pointer'}>
                <FieldLayout orientation="horizontal">
                  {/* Named by its title alone: the label around it holds the hint too, which is its description */}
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
      <FormActions>
        <Button variant="secondary" onClick={onCancel}>
          {t('c:cancel')}
        </Button>
      </FormActions>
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
      <ConfirmForm
        variant="destructive"
        label={t('c:export.stop')}
        onConfirm={onStop}
        onCancel={onContinue}
        cancelLabel="c:continue"
        pending={false}
        allowOffline
      />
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
      <FormActions>
        <Button onClick={close}>{t('c:close')}</Button>
      </FormActions>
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
      <FormActions>
        {status !== 'unlisted' && (
          <Link {...route} onClick={close} className={buttonVariants({ variant: status === 'ready' ? 'default' : 'secondary' })}>
            {t('c:export.go_to_exports')}
          </Link>
        )}
        <Button variant={status === 'unlisted' ? 'default' : 'ghost'} onClick={close}>
          {t('c:close')}
        </Button>
      </FormActions>
    </div>
  );
}
