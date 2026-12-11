// review status:unreviewed

export const toWsUrl = (httpUrl: string): string => httpUrl.replace(/^http/, 'ws');
