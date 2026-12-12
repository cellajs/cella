// review:flipvanhaaren status:reviewed (2026-12-12, 884114b9)

export const toWsUrl = (httpUrl: string): string => httpUrl.replace(/^http/, 'ws');
