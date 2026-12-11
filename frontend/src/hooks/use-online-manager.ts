// review status:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

const getIsOnline = () => onlineManager.isOnline();

export const useOnlineManager = () => useSyncExternalStore(onlineManager.subscribe, getIsOnline);
