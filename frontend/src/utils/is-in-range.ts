// review:flipvanhaaren status:reviewed (2026-12-12, 88d2cb68)

export const isInRange = (length: number, value: string) => {
  const parsed = Number.parseInt(value, 10);
  return parsed >= 1 && parsed <= length;
};
