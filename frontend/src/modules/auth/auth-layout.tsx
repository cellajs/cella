// review:unreviewed

import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { AuthArt } from '~/auth-art.app';
import { AppFooterLinks, type FooterLink } from '~/modules/common/app-footer';
import { Logo } from '~/modules/common/logo';
import '~/modules/auth/auth-layout.css';

export function AuthLayout() {
  const { t } = useTranslation();
  const pathname = useRouterState({ select: (state) => (state.resolvedLocation ?? state.location).pathname });

  const authFooterLinks: FooterLink[] = [{ id: 'about', href: appConfig.aboutUrl }];

  if (pathname !== '/auth/authenticate') authFooterLinks.unshift({ id: 'sign_in', href: '/auth/authenticate' });

  return (
    <div
      data-slot="auth-layout"
      className="group/auth-layout rich-gradient container flex min-h-[90svh] flex-col items-center overflow-y-clip pt-8 pb-40 before:fixed after:fixed sm:min-h-svh"
    >
      <AuthArt />

      {/* Containing block for the veil, outside the content column's entrance transform */}
      <div className="relative my-auto">
        <div className="pointer-events-none absolute inset-0 transition-opacity duration-500 ease-out starting:opacity-0">
          <div className="rich-veil-gradient" />
          <div className="rich-veil-background" />
        </div>

        {/* `main>[data-shown]` is a loading page's Spinner: the entrance waits until it is gone */}
        <div className="xs:w-80 flex w-[90vw] translate-y-4 animate-[auth-enter_500ms_var(--ease-out)] flex-col gap-4 has-[.error-notice]:w-[90vw] has-[main>[data-shown]]:animate-none motion-reduce:animate-none sm:w-lg has-[.error-notice]:sm:w-200">
          <main className="flex flex-col gap-4 focus:outline-hidden">
            <Outlet />
          </main>

          {/* An error notice brings its own footer, a loading page would push this down once it has content,
              and the sign-out page offers no way out while it works */}
          <div
            hidden={pathname === '/auth/sign-out'}
            className="contents group-has-[.error-notice]/auth-layout:hidden group-has-[main>[data-shown]]/auth-layout:hidden"
          >
            <Link
              to="/about"
              draggable={false}
              className="focus-effect active:press mx-auto rounded-md p-4 transition-transform sm:hover:scale-105"
              aria-label={t('c:go_to_resource', { resource: t('c:about') })}
            >
              <Logo size="lg" title={t('c:go_to_resource', { resource: t('c:about') })} />
            </Link>

            <AppFooterLinks className="justify-center" links={authFooterLinks} />
          </div>
        </div>
      </div>
    </div>
  );
}
