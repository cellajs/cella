// review:flipvanhaaren status:reviewed (2026-12-12, 9b42b1f9)

export const regionName = (code: string, language: string) => {
  try {
    return new Intl.DisplayNames([language], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
};
