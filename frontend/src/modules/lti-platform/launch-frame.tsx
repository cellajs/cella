// review:unreviewed

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LtiResourceLink } from 'sdk';
import { presentationChangedSubject, type presentationChangeSchema, presentationSubject, readySubject } from 'shared/embedded-presentation';
import type { z } from 'zod';
import { getErrorInfo } from '~/lib/get-error-info';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { Spinner } from '~/modules/common/spinner';
import { uiStore } from '~/modules/common/ui-store';
import { channelOrganizationId } from '~/modules/entities/channel-organization-id';
import { answerPresentationMessage, type FramePresentation } from '~/modules/lti-platform/frame-presentation';
import { answerStorageMessage, type PlatformStorage } from '~/modules/lti-platform/platform-storage';
import { type ResourceLinkChannel, useStartLtiLaunchMutation } from '~/modules/lti-platform/query';
import { Button } from '~/modules/ui/button';

/** How long the status stays after the frame's last page load, for an LTI tool that never asked how to present itself. */
const quietMs = 300;

/** The same wait for an LTI tool that asked: its ready message lifts the status sooner. */
const readyWaitMs = 3000;

/** How long after the launch started the status lifts, whatever the frame shows. */
const maxCoverMs = 10_000;

interface LtiLaunchFrameProps {
  channel: ResourceLinkChannel;
  resourceLink: Pick<LtiResourceLink, 'id' | 'title'>;
}

/** Launches a resource link's LTI tool in a frame that may not navigate the page around it. */
export function LtiLaunchFrame({ channel, resourceLink }: LtiLaunchFrameProps) {
  const { t } = useTranslation();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const { mutate, data: launch, error } = useStartLtiLaunchMutation();
  // Kept across StrictMode's simulated remount: the remount starts no second launch
  const startedForRef = useRef<string | null>(null);
  // The launch whose frame shows: the status covers the frame of any other, as after "try again"
  const [shownUrl, setShownUrl] = useState<string | null>(null);
  const covered = !launch || shownUrl !== launch.url;

  const start = () =>
    mutate({ path: { tenantId: channel.tenantId, organizationId: channelOrganizationId(channel), ltiResourceLinkId: resourceLink.id } });

  // A launch record is spent once: every mount starts its own launch.
  const startOnMount = useEffectEvent(start);
  useEffect(() => {
    if (startedForRef.current === resourceLink.id) return;
    startedForRef.current = resourceLink.id;
    startOnMount();
  }, [resourceLink.id]);

  // One launch's talk with its frame: platform storage, how the LTI tool presents itself, and when the status lifts.
  useEffect(() => {
    const frame = frameRef.current;
    if (!launch || !frame) return;
    const storage: PlatformStorage = new Map();
    const startedAt = Date.now();
    let lifted = false;
    let askedOrigin: string | null = null;
    let waitTimer: number | undefined;

    const lift = () => {
      lifted = true;
      setShownUrl(launch.url);
    };
    const liftAfter = (ms: number) => {
      window.clearTimeout(waitTimer);
      if (!lifted) waitTimer = window.setTimeout(lift, ms);
    };
    const deadlineTimer = window.setTimeout(lift, maxCoverMs);

    // A launch page that forwards while it loads fires no load event: each load is a page that stays
    const onLoad = () => liftAfter(askedOrigin ? readyWaitMs : quietMs);

    const presentation = (): FramePresentation => ({
      color_scheme: uiStore.getState().mode,
      covered: !lifted,
      cover_timeout_ms: lifted ? 0 : Math.max(0, startedAt + maxCoverMs - Date.now()),
    });
    const onMessage = (event: MessageEvent) => {
      const source = frame.contentWindow;
      const answer = answerPresentationMessage(event, { frame: source, presentation });
      if (answer?.subject === presentationSubject) {
        askedOrigin = answer.targetOrigin;
        liftAfter(readyWaitMs);
      }
      if (answer?.subject === readySubject) lift();
      const reply = answer ?? answerStorageMessage(event, { frame: source, storage });
      if (reply) source?.postMessage(reply.message, reply.targetOrigin);
    };

    const stopFollowingMode = uiStore.subscribe((state, prev) => {
      if (!askedOrigin || state.mode === prev.mode) return;
      const change: z.input<typeof presentationChangeSchema> = { subject: presentationChangedSubject, color_scheme: state.mode };
      frame.contentWindow?.postMessage(change, askedOrigin);
    });

    frame.addEventListener('load', onLoad);
    window.addEventListener('message', onMessage);
    return () => {
      frame.removeEventListener('load', onLoad);
      window.removeEventListener('message', onMessage);
      stopFollowingMode();
      window.clearTimeout(waitTimer);
      window.clearTimeout(deadlineTimer);
    };
  }, [launch]);

  if (error) {
    return (
      <ContentPlaceholder title="c:lti_launch_failed" titleOptions={{ name: resourceLink.title }}>
        <p className="text-muted-foreground mb-4 max-w-md text-sm">{getErrorInfo({ error }).message}</p>
        <Button variant="outline" onClick={start}>
          {t('c:try_again')}
        </Button>
      </ContentPlaceholder>
    );
  }

  return (
    <div className="relative h-[calc(100dvh-12rem)] min-h-96">
      {launch && (
        <iframe
          ref={frameRef}
          key={launch.url}
          src={launch.url}
          title={resourceLink.title}
          sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-downloads"
          allow="fullscreen; clipboard-write"
          inert={covered}
          className="absolute inset-0 size-full border-0"
        />
      )}
      {covered && (
        <div role="status" className="bg-background absolute inset-0 flex flex-col items-center gap-4 p-8">
          <Spinner noDelay />
          <p className="text-muted-foreground text-sm">{t('c:lti_launch_loading', { name: resourceLink.title })}</p>
        </div>
      )}
    </div>
  );
}
