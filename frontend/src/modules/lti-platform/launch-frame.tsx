// review:unreviewed

import { type CSSProperties, useEffect, useEffectEvent, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { LtiResourceLink } from 'sdk';
import { getErrorInfo } from '~/lib/get-error-info';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { Spinner } from '~/modules/common/spinner';
import { stackOffsetCss } from '~/modules/common/sticky-box';
import { channelOrganizationId } from '~/modules/entities/channel-organization-id';
import type { OrgChannel } from '~/modules/entities/types';
import { useStartLtiLaunchMutation } from '~/modules/lti-platform/query';
import { useLaunchFrame } from '~/modules/lti-platform/use-launch-frame';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface LtiLaunchFrameProps {
  channel: OrgChannel;
  resourceLink: Pick<LtiResourceLink, 'id' | 'title'>;
  open: boolean;
  /** Launched before the person opened the tab: the LTI tool then sets nothing up for them, and may stop. */
  ahead: boolean;
  /** Keeps the frame loaded off the page while its tab is not open; a sheet hides its own. */
  hides: boolean;
  onPinned: () => void;
  /** The tab is open and its launch ahead stopped: it takes a new launch. */
  onStoppedAhead: () => void;
}

/** Another site's page may not take the keyboard from the page around it, nor play on out of view; Chrome and Edge know both. */
const framePolicy = "fullscreen; clipboard-write; focus-without-user-activation 'none'; media-playback-while-not-visible 'none'";

/** The window below the bars that stay in view. */
const roomStyle: CSSProperties = {
  '--frame-top': stackOffsetCss(),
  '--frame-fit': 'calc(100dvh - var(--frame-top) - var(--bottom-bar))',
};

/**
 * Launches a resource link's LTI tool in a frame that may not navigate the page around it.
 * An LTI tool that asks for a pinned frame gets one of the window's size, and the page scrolls its content;
 * any other gets the height it reports, or most of the window.
 */
export function LtiLaunchFrame({ channel, resourceLink, open, ahead, hides, onPinned, onStoppedAhead }: LtiLaunchFrameProps) {
  const { t } = useTranslation();
  const { mutate, data: launch, error } = useStartLtiLaunchMutation();
  const { roomRef, frameRef, onLoad, pinned, height, sized, stayedUnpinned } = useLaunchFrame({
    resourceLinkId: resourceLink.id,
    launchUrl: launch?.url,
    open,
    onPinned,
  });
  const shown = sized || (stayedUnpinned && !ahead);
  // Kept across StrictMode's simulated remount: the remount starts no second launch
  const startedForRef = useRef<string | null>(null);

  const start = () =>
    mutate({ path: { organizationId: channelOrganizationId(channel), ltiResourceLinkId: resourceLink.id }, query: { preload: ahead } });

  // A launch record is spent once: every mount starts its own launch.
  const startOnMount = useEffectEvent(start);
  useEffect(() => {
    if (startedForRef.current === resourceLink.id) return;
    startedForRef.current = resourceLink.id;
    startOnMount();
  }, [resourceLink.id]);

  const stoppedAhead = ahead && (!!error || stayedUnpinned);
  const startOver = useEffectEvent(onStoppedAhead);
  useEffect(() => {
    if (open && stoppedAhead) startOver();
  }, [open, stoppedAhead]);

  if (error) {
    if (ahead) return null;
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
    <div
      ref={roomRef}
      data-full-bleed={hides ? undefined : true}
      style={{ ...roomStyle, height: pinned && !hides ? height : undefined }}
      className={cn(
        'relative min-h-96 [--bottom-bar:0px] in-data-[slot=sheet-content]:[--bottom-bar:0px]! max-sm:not-in-[.floating-nav]:[--bottom-bar:calc(4rem+var(--bottom-inset))]',
        pinned && 'min-h-(--frame-fit)',
        // Full size for its content and out of view for its page; contained, so it scrolls nothing
        hides && 'invisible absolute inset-x-0 h-0 min-h-0 -translate-x-[200vw] contain-layout',
      )}
    >
      {!shown && (
        <div role="status" className="absolute inset-x-0 top-0 flex flex-col items-center gap-4 p-8">
          <Spinner />
          <p className="text-muted-foreground text-sm">{t('c:lti_launch_loading', { name: resourceLink.title })}</p>
        </div>
      )}
      {launch && (
        <iframe
          ref={frameRef}
          key={launch.url}
          src={launch.url}
          title={resourceLink.title}
          onLoad={onLoad}
          inert={!shown || !open}
          sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-downloads"
          allow={framePolicy}
          style={{ height: pinned ? undefined : height }}
          // The color scheme on the iframe itself: WebKit gives the page in it no inherited one
          className={cn(
            'block w-full border-0 scheme-light dark:scheme-dark',
            pinned ? 'sticky top-(--frame-top) h-(--frame-fit)' : 'h-[80dvh] min-h-96',
            !shown && 'opacity-0',
          )}
        />
      )}
    </div>
  );
}
