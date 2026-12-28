import { useEffect, useMemo } from 'react';
import { Platform } from 'react-native';

import { menuGuard } from '../core/gesture';

/**
 * Keeps a row with a long-press menu from opening when the finger lifts. Spread `menu` onto the MenuView and
 * wrap the row's press in `press`. Only Android needs it: iOS cancels the row's touch when its menu opens.
 * A row that is sometimes drawn without its menu passes `hasMenu`.
 */
export function useMenuGuard(hasMenu = true) {
  const guard = useMemo(menuGuard, []);
  // A menu taken away while it is open never says it closed, and the row would drop every press after that.
  useEffect(() => {
    if (!hasMenu) guard.closed();
  }, [guard, hasMenu]);
  return { menu: Platform.OS === 'android' ? { onOpenMenu: guard.opened, onCloseMenu: guard.closed } : {}, press: guard.press };
}
