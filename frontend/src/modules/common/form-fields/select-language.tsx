// review:unreviewed

import { useTranslation } from 'react-i18next';
import type { Language } from 'shared';
import { ResponsiveSelect } from '~/modules/common/form-fields/responsive-select';

interface SelectLanguageProps {
  options: Language[];
  value: Language;
  onChange: (value: Language) => void;
  /** See `ResponsiveSelect`. */
  labelId?: string;
}

export function SelectLanguage({ options, value, onChange, labelId }: SelectLanguageProps) {
  const { t } = useTranslation();

  const selectOptions = options.map((lang) => ({ value: lang, label: t(`c:${lang}`), lang }));

  return (
    <ResponsiveSelect
      options={selectOptions}
      value={value}
      onChange={onChange}
      placeholder={t('c:select_resource', { resource: t('c:language_code') })}
      labelId={labelId}
      disabled={options.length < 2}
      className="w-full"
    />
  );
}
