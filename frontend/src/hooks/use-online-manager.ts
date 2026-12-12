// review:flipvanhaaren status:reviewed (2026-12-12, 61dfe107)

import { onlineManager } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

const getIsOnline = () => onlineManager.isOnline();

export const useOnlineManager = () => useSyncExternalStore(onlineManager.subscribe, getIsOnline);
