import { useWindowDimensions } from 'react-native';

import { CARD_SHEET_MIN_WIDTH, layoutFor, type LayoutMode } from '../core/layout';

export interface Layout {
  width: number;
  height: number;
  mode: LayoutMode;
  /** Show the approval prompt as a centered card instead of a bottom sheet. */
  cardSheet: boolean;
}

/**
 * The current window's layout. Reads the live window size, so rotation, Split
 * View, Stage Manager and folding all re-render with the right mode (D15).
 */
export function useLayout(): Layout {
  const { width, height } = useWindowDimensions();
  return { width, height, mode: layoutFor(width), cardSheet: width >= CARD_SHEET_MIN_WIDTH };
}
