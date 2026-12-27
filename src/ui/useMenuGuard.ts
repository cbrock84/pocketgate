import { useMemo } from 'react';
import { Platform } from 'react-native';

import { menuGuard } from '../core/gesture';

/**
 * Keeps a row with a long-press menu from opening when the finger lifts. Spread `menu` onto the MenuView and
 * wrap the row's press in `press`. Only Android needs it: iOS cancels the row's touch when its menu opens.
 */
export function useMenuGuard() {
  return useMemo(() => {
    const guard = menuGuard();
    return { menu: Platform.OS === 'android' ? { onOpenMenu: guard.opened, onCloseMenu: guard.closed } : {}, press: guard.press };
  }, []);
}
