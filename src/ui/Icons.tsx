import Svg, { Path, Rect } from 'react-native-svg';

interface Props {
  color: string;
  size?: number;
}

const stroke = { strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none' } as const;

export function PlusIcon({ color, size = 22 }: Props) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M12 5v14M5 12h14" stroke={color} {...stroke} />
    </Svg>
  );
}

export function MicIcon({ color, size = 22 }: Props) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect x={9} y={3} width={6} height={11} rx={3} stroke={color} {...stroke} />
      <Path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" stroke={color} {...stroke} />
    </Svg>
  );
}

export function StopIcon({ color, size = 22 }: Props) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect x={7} y={7} width={10} height={10} rx={2} fill={color} />
    </Svg>
  );
}

export function ClipIcon({ color, size = 14 }: Props) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.4 3.4 0 0 1 4.8 4.8l-8.4 8.4a1.8 1.8 0 0 1-2.5-2.5l7.6-7.6" stroke={color} {...stroke} />
    </Svg>
  );
}

/** New chat: a square with a pencil, after the system's compose symbol. */
export function ComposeIcon({ color, size = 22 }: Props) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5" stroke={color} {...stroke} />
      <Path d="M17.6 3.6a2 2 0 0 1 2.8 2.8L12 14.8l-3.6.8.8-3.6z" stroke={color} {...stroke} />
    </Svg>
  );
}

export function CloseIcon({ color, size = 22 }: Props) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M6 6l12 12M18 6L6 18" stroke={color} {...stroke} />
    </Svg>
  );
}

/** Show or hide the Chats list: a window with its left column marked, after the system's sidebar symbol. */
export function SidebarIcon({ color, size = 22 }: Props) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect x={3} y={4.5} width={18} height={15} rx={3} stroke={color} {...stroke} />
      <Path d="M9.5 4.5v15M5.75 8.5h1.5M5.75 11.5h1.5" stroke={color} {...stroke} />
    </Svg>
  );
}

/** Open a chat beside this one: a window split down the middle, after the system's split symbol. */
export function SplitIcon({ color, size = 22 }: Props) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect x={3} y={4.5} width={18} height={15} rx={3} stroke={color} {...stroke} />
      <Path d="M12 4.5v15" stroke={color} {...stroke} />
    </Svg>
  );
}

/** Swap the two chats' sides: two arrows passing each other. */
export function SwapIcon({ color, size = 22 }: Props) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4" stroke={color} {...stroke} />
    </Svg>
  );
}
