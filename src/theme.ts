import { pyshChatThemes, usePyshChatTheme } from './pyshChatTheme';
function palette(mode: 'light' | 'dark') {
  const base = pyshChatThemes[mode];
  const light = mode === 'light';
  return {
    ...base,
    light,
    page: base.background,
    card: base.surface,
    accent: base.primary,
    input: light ? '#E5EBF5' : '#1B3147',
    placeholder: light ? '#50627A' : '#92A5BD',
    avatar: base.iconBackground,
    action: base.iconBackground,
    ripple: light ? '#A5E4D5' : '#32506A',
    warning: light ? '#A73324' : '#FFAE98',
    notice: light ? '#895000' : '#FFD38B',
    danger: light ? '#AD3026' : '#FF9D98',
    dangerSurface: light ? '#FFE6E3' : '#382331',
    viewer: base.background,
    overlay: light ? '#FFFFFFE6' : '#081224B8',
    track: light ? '#08122444' : '#FFFFFF55',
  };
}
const dark = palette('dark'),
  light = palette('light');
export function themed<T>(create: (colors: typeof dark) => T) {
  const day = { colors: light, styles: create(light) };
  const night = { colors: dark, styles: create(dark) };
  return function useStyles() {
    return usePyshChatTheme() === pyshChatThemes.light ? day : night;
  };
}
