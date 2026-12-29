// review:unreviewed

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig, type Language } from 'shared';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { InputTriggerButton } from '~/modules/common/form-fields/input-trigger-button';
import { SelectDrawer } from '~/modules/common/form-fields/select-drawer';
import { Select, SelectContent, SelectItem, SelectTrigger } from '~/modules/ui/select';

interface SelectLanguagesProps {
  value: Language[];
  onChange: (value: Language[]) => void;
  id?: string;
}

/** A select of many languages: a popup above `sm`, a drawer below; the last language stays. */
export function SelectLanguages({ value, onChange, id }: SelectLanguagesProps) {
  const { t } = useTranslation();
  const isMobile = useBreakpointBelow('sm');
  const [drawerOpen, setDrawerOpen] = useState(false);

  const languageLabel = (lang: Language) => (
    <span className="truncate" lang={lang}>
      {t(`c:${lang}`)}
    </span>
  );

  const change = (next: Language[]) => {
    if (next.length) onChange(next);
  };

  const triggerProps = {
    id,
    disabled: appConfig.languageCodes.length < 2,
    'aria-label': `${t('c:select_resource', { resource: t('c:language_codes') })}: ${value.map((lang) => t(`c:${lang}`)).join(', ')}`,
    className: 'w-full',
  };
  const triggerContent =
    value.length > 0 ? (
      <div className="flex items-center truncate">
        {value.map((lang, index) => (
          <span key={lang} className="mr-2 flex items-center truncate">
            {languageLabel(lang)}
            {index !== value.length - 1 && ','}
          </span>
        ))}
      </div>
    ) : (
      <span className="text-muted-foreground">{t('c:select_resource', { resource: t('c:language_codes') })}</span>
    );

  if (isMobile) {
    return (
      <>
        <InputTriggerButton {...triggerProps} onClick={() => setDrawerOpen(true)}>
          {triggerContent}
        </InputTriggerButton>
        <SelectDrawer
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
          title={t('c:select_resource', { resource: t('c:language_codes') })}
          titleHidden
          options={appConfig.languageCodes.map((lang) => ({ value: lang, label: languageLabel(lang) }))}
          selected={value}
          onSelect={(lang) => change(value.includes(lang) ? value.filter((other) => other !== lang) : [...value, lang])}
        />
      </>
    );
  }

  return (
    <Select multiple value={value} onValueChange={change}>
      <SelectTrigger {...triggerProps}>{triggerContent}</SelectTrigger>
      <SelectContent>
        {appConfig.languageCodes.map((lang) => (
          // `label` keys typeahead
          <SelectItem key={lang} value={lang} label={t(`c:${lang}`)}>
            {languageLabel(lang)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
