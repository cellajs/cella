// review:unreviewed

import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { ImageUpIcon, LogOutIcon, RefreshCwIcon, SettingsIcon, UserRoundIcon, WrenchIcon } from 'lucide-react';
import { useEffect, useEffectEvent, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { memoryBoot } from '~/lib/memory-boot';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import { lastTriggerRef } from '~/modules/common/overlay/trigger-focus';
import { PlaceholderCover } from '~/modules/common/placeholder-cover';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { TooltipButton } from '~/modules/common/tooltip-button';
import { openImageUpload } from '~/modules/common/uploader/open-image-upload';
import { navSheetId } from '~/modules/navigation/nav-sheet';
import { NavSheetFrame } from '~/modules/navigation/nav-sheet-frame';
import { NavSheetRow } from '~/modules/navigation/nav-sheet-row';
import { navigationStore } from '~/modules/navigation/navigation-store';
import { Button } from '~/modules/ui/button';
import { ProfilePictureButton } from '~/modules/user/profile-picture-button';
import { useUpdateUser } from '~/modules/user/query';
import { hasUserProfiles } from '~/modules/user/use-open-user-sheet';
import { useCurrentUser, useUserStore } from '~/modules/user/user-store';
import { cn } from '~/utils/cn';

const isInstalledApp = () => window.matchMedia('(display-mode: standalone)').matches || ('standalone' in navigator && navigator.standalone === true);

const revealOnCoverHover =
  'opacity-0 transition-opacity duration-300 pointer-coarse:opacity-100 max-sm:opacity-100 focus-visible:opacity-100 group-hover/cover:opacity-100';

const frostedButton = 'bg-background/50 backdrop-blur-xs hover:bg-background/75 dark:bg-background/75';

export function AccountSheet() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useCurrentUser();
  const isSystemAdmin = useUserStore((state) => state.isSystemAdmin);
  const isMobile = useBreakpointBelow('sm', false);
  const isOnline = useOnlineManager();

  const router = useRouter();
  const queryClient = useQueryClient();
  const { mutate: updateUser } = useUpdateUser(user.id);

  const frameRef = useRef<HTMLDivElement>(null);

  const onOpen = useEffectEvent(() => {
    // Preloading lets the sign-out page show at once, also on a slow connection
    void router.preloadRoute({ to: '/auth/sign-out' }).catch(() => {});
    if (isMobile) return;
    const firstRow = frameRef.current?.querySelector<HTMLElement>('#btn-profile, #btn-account');
    firstRow?.focus();
  });
  useEffect(() => {
    onOpen();
  }, []);

  // Unless `keepNavOpen`, every sheet closes; the profile sheet returns focus to the nav button
  const openProfile = () => {
    if (!navigationStore.getState().keepNavOpen) {
      const navTrigger = sheeter.getState().get(navSheetId)?.triggerRef.current;
      if (navTrigger instanceof HTMLButtonElement) lastTriggerRef.current = navTrigger;
      // Without the blur, the profile sheet stashes this sheet's button as its trigger
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      sheeter.getState().removeAll();
    }
    void navigate({ to: '.', search: (prev) => ({ ...prev, userSheetId: user.id }), resetScroll: false });
  };

  // Pull to refresh as a button: the installed app has no browser reload
  const refresh = () => {
    if (!isOnline) return toastOffline('c:offline.refresh');
    if (!navigationStore.getState().keepNavOpen) sheeter.getState().removeAll();
    void Promise.allSettled([queryClient.invalidateQueries(), router.invalidate()]);
  };

  const profileLabel = t('c:view_resource', { resource: t('c:profile') });
  const coverClass = 'relative block h-40 w-full bg-cover bg-center';
  const coverStyle = user.bannerUrl ? { backgroundImage: `url(${user.bannerUrl})` } : {};
  const cover = !user.bannerUrl && <PlaceholderCover id={user.id} />;
  const coverLabel = t(user.bannerUrl ? 'c:change_resource' : 'c:upload_resource', { resource: t('c:cover') });

  const uploadCover = () =>
    openImageUpload({
      templateId: 'banner',
      title: coverLabel,
      onUploaded: (bannerUrl) => updateUser({ bannerUrl }, { toastMessage: t('c:success.upload_cover') }),
      onDelete: user.bannerUrl
        ? () => updateUser({ bannerUrl: null }, { toastMessage: t('c:success.delete_resource', { resource: t('c:cover') }) })
        : undefined,
    });

  return (
    <NavSheetFrame ref={frameRef} panels>
      <h2 className="sr-only">{t('c:account')}</h2>
      <div className="group/cover relative">
        {hasUserProfiles() ? (
          <button type="button" tabIndex={-1} aria-label={profileLabel} onClick={openProfile} className={coverClass} style={coverStyle}>
            {cover}
          </button>
        ) : (
          <div aria-hidden className={coverClass} style={coverStyle}>
            {cover}
          </div>
        )}
        {/* Cover and bar line up with a page header that has no uploaded cover */}
        <div className="bg-background/50 dark:bg-background/75 pointer-events-none absolute inset-x-0 bottom-0 h-16 px-3 pt-7 text-center backdrop-blur-xs">
          <div className="absolute -top-15 left-1/2 -translate-x-1/2">
            {/* Pops in once the sheet is open */}
            <div className="transition-[opacity,scale] delay-200 duration-300 ease-out starting:opacity-0 motion-safe:starting:scale-80">
              <EntityAvatar className="size-20 ring-4 ring-black/10" entity={user} />
            </div>
            <ProfilePictureButton user={user} className={revealOnCoverHover} />
          </div>
          <p className="max-w-full truncate text-base font-semibold">{user.name}</p>
        </div>
        {appConfig.has.uploads && (
          <TooltipButton toolTipContent={coverLabel} side="left">
            <Button
              variant="glass"
              size="icon-xs"
              onClick={uploadCover}
              className={cn('absolute top-4 right-4 max-sm:size-10', frostedButton, revealOnCoverHover)}
            >
              <ImageUpIcon />
            </Button>
          </TooltipButton>
        )}
      </div>
      <div className="mt-3 flex flex-col gap-1 px-3">
        {hasUserProfiles() && <NavSheetRow icon={UserRoundIcon} id="btn-profile" label={profileLabel} onClick={openProfile} />}
        {!memoryBoot && <NavSheetRow isOnline={isOnline} icon={SettingsIcon} id="btn-account" label={t('c:account_settings')} to="/account" />}
        {isSystemAdmin && <NavSheetRow isOnline={isOnline} icon={WrenchIcon} id="btn-system" label={t('c:system_panel')} to="/system" />}
        {isInstalledApp() && <NavSheetRow icon={RefreshCwIcon} id="btn-refresh" label={t('c:refresh')} onClick={refresh} />}
        {!memoryBoot && (
          <NavSheetRow isOnline={isOnline} icon={LogOutIcon} id="btn-signout" label={t('c:sign_out')} to="/auth/sign-out" destructive />
        )}
      </div>
    </NavSheetFrame>
  );
}
