// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import i18n from 'i18next';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig, type Language } from 'shared';
import { setChatLanguage } from '~/modules/common/chat-support/ask-for-help';
import { DropdownSelectItem } from '~/modules/common/dropdowner/dropdown-select-item';
import { dropdowner } from '~/modules/common/dropdowner/dropdowner-store';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { useUpdateSelfMutation } from '~/modules/me/query';
import { Button } from '~/modules/ui/button';
import { useUserStore } from '~/modules/user/user-store';

export function UserLanguage() {
  const { t } = useTranslation();
  const triggerRef = useRef<HTMLButtonElement>(null);

  const user = useUserStore((state) => state.user);
  const currentLanguage = user?.languageCode || i18n.languages[0];
  const { mutate: updateSelf } = useUpdateSelfMutation();

  const changeLanguage = (language: Language) => {
    if (!onlineManager.isOnline()) return toastOffline('c:offline.change_language');
    setChatLanguage(language);
    i18n.changeLanguage(language);
    if (user) updateSelf({ body: { languageCode: language } });
  };

  if (appConfig.languageCodes.length < 2) return null;

  const openDropdown = () =>
    dropdowner.getState().create(
      <div className="flex flex-col">
        {appConfig.languageCodes.map((language) => (
          <DropdownSelectItem key={language} selected={currentLanguage === language} onSelect={() => changeLanguage(language)}>
            <span lang={language}>{t(`c:${language}`)}</span>
          </DropdownSelectItem>
        ))}
      </div>,
      { id: 'user-language', triggerRef, kind: 'menu' },
    );

  return (
    <Button
      ref={triggerRef}
      variant="ghost"
      size="icon"
      className="data-dropdowner-active:bg-muted"
      aria-label={`${currentLanguage.toUpperCase()}, ${t('c:change_resource', { resource: t('c:language_code') })}`}
      onClick={openDropdown}
    >
      <span className="font-normal">{currentLanguage.toUpperCase()}</span>
    </Button>
  );
}
