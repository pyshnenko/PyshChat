import { useColorScheme } from 'react-native';

export const pyshChatThemes = {
  dark: {
    background: '#091523',
    surface: '#132438',
    text: '#F2F7FC',
    muted: '#B3C4D6',
    primary: '#61EBC6',
    onPrimary: '#091523',
    secondary: '#203649',
    onSecondary: '#F2F7FC',
    iconBackground: '#1B414B',
    divider: '#3D5267',
  },
  light: {
    background: '#F4F7FA',
    surface: '#FFFFFF',
    text: '#102338',
    muted: '#52647A',
    primary: '#007564',
    onPrimary: '#FFFFFF',
    secondary: '#D2EBEB',
    onSecondary: '#102338',
    iconBackground: '#DDF4F0',
    divider: '#CCD7E1',
  },
} as const;

export type PyshChatMode = keyof typeof pyshChatThemes | 'system';

export function usePyshChatTheme(mode: PyshChatMode = 'system') {
  const system = useColorScheme();
  const resolved =
    mode === 'system' ? (system === 'dark' ? 'dark' : 'light') : mode;
  return pyshChatThemes[resolved];
}
