import { useMemo, useState } from 'react';

/**
 * Pointer hover for iPad trackpads and mice, and Android pointers. Spread the
 * handlers onto a Pressable and style on `hovered`. Touch never sets it.
 */
export function useHover() {
  const [hovered, setHovered] = useState(false);
  const handlers = useMemo(() => ({ onHoverIn: () => setHovered(true), onHoverOut: () => setHovered(false) }), []);
  return [hovered, handlers] as const;
}
