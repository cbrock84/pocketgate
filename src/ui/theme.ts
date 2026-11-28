import { useColorScheme } from 'react-native';

const light = {
  bg: '#F7F7F5',
  surface: '#FFFFFF',
  text: '#1B1B1A',
  muted: '#6B6B66',
  border: '#E2E2DD',
  accent: '#2F5D50',
  accentText: '#FFFFFF',
  userBubble: '#2F5D50',
  userText: '#FFFFFF',
  warnBg: '#FFF4E0',
  warnBorder: '#E7B95A',
  error: '#B3261E',
  code: '#F0F0EC',
};

const dark: typeof light = {
  bg: '#121211',
  surface: '#1D1D1B',
  text: '#ECECE8',
  muted: '#9A9A93',
  border: '#33332F',
  accent: '#7FB8A6',
  accentText: '#0E1A16',
  userBubble: '#3C6E60',
  userText: '#FFFFFF',
  warnBg: '#2E2615',
  warnBorder: '#8A6A2A',
  error: '#F2B8B5',
  code: '#262624',
};

export type Theme = typeof light;

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light;
}

export const mono = { fontFamily: 'Menlo' } as const;
