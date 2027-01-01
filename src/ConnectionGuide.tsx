import React, { useEffect, useState } from 'react';
import {
  Alert,
  BackHandler,
  Modal,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import { Icon } from './Lobby';
import { call } from './runtime';
import { themed } from './theme';

const titles = [
  'Одна сеть для всех',
  'Как создать комнату',
  'Как подключиться',
];

function GuideArt({ step, web }: { step: number; web: boolean }) {
  const { colors: c } = useStyles();
  const { height } = useWindowDimensions();
  const artHeight = Math.max(86, Math.min((height - 350) * 0.41, 215));
  return (
    <Svg
      width="100%"
      height={artHeight}
      viewBox="0 0 300 168"
      accessible={false}
    >
      {[78, 59, 40].map(r => (
        <Circle
          key={r}
          cx={150}
          cy={84}
          r={r}
          fill={c.primary}
          fillOpacity={0.04}
          stroke={c.primary}
          strokeOpacity={0.24}
        />
      ))}
      <G
        stroke={c.primary}
        strokeWidth={2.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      >
        {step === 0 ? (
          <>
            <Path d="M74 87H226" strokeDasharray="3 7" strokeOpacity={0.65} />
            {[29, 223].map(x => (
              <G key={x} transform={'translate(' + x + ' 46)'}>
                <Rect width={48} height={80} rx={10} fill={c.card} />
                <Path d="M19 7h10M19 72h10" />
                <Path d="M14 30h20v14H23l-6 5v-5h-3z" fill={c.iconBackground} />
              </G>
            ))}
            <Circle cx={150} cy={84} r={39} fill={c.primary} />
            <Path
              d="M128 78q22-20 44 0M135 86q15-14 30 0M142 94q8-7 16 0"
              stroke={c.onPrimary}
              strokeWidth={4}
            />
            <Circle
              cx={150}
              cy={102}
              r={2.8}
              fill={c.onPrimary}
              stroke="none"
            />
          </>
        ) : step === 1 ? (
          <>
            <Rect
              x={100}
              y={20}
              width={85}
              height={130}
              rx={15}
              fill={c.card}
            />
            <Path d="M134 29h17M135 141h16" />
            <Path d="M114 48h55v22h-44l-8 6v-6h-3Z" fill={c.iconBackground} />
            <Path
              d="M123 57h33M123 63h18M116 98h19M116 108h29"
              strokeOpacity={0.65}
            />
            <Circle
              cx={192}
              cy={107}
              r={35}
              fill={c.primary}
              stroke={c.page}
              strokeWidth={4}
            />
            <G stroke={c.onPrimary} strokeWidth={3}>
              <Circle cx={186} cy={98} r={7} />
              <Path d="M173 120v-3q0-7 13-7t13 7v3M207 97v14M200 104h14" />
            </G>
          </>
        ) : web ? (
          <>
            <Rect x={65} y={33} width={170} height={98} rx={10} fill={c.card} />
            <Path d="M52 129h196l-8 10H60zM66 53h168" fill={c.iconBackground} />
            <Path d="M78 43h1m7 0h1m7 0h1" />
            <Rect
              x={131}
              y={84}
              width={38}
              height={28}
              rx={6}
              fill={c.primary}
            />
            <Path d="M139 83v-6a11 11 0 0 1 22 0v6" />
            <Path d="M150 95v6" stroke={c.onPrimary} strokeWidth={4} />
          </>
        ) : (
          <>
            <Rect
              x={95}
              y={29}
              width={110}
              height={110}
              rx={16}
              fill={c.card}
            />
            <Path
              d="M108 43h30v30h-30zM162 43h30v30h-30zM108 96h30v30h-30zM118 53h10v10h-10zM172 53h10v10h-10zM118 106h10v10h-10zM148 43v15m0 11v9M150 97h13v12h15v16M151 109v16h11M179 97h12v13m0 14v1"
              strokeWidth={4}
            />
            <Path d="M81 84h138" strokeWidth={4} />
          </>
        )}
      </G>
    </Svg>
  );
}

type Props = { replay?: boolean; onFinish: () => void };
export function ConnectionGuide({ replay = false, onFinish }: Props) {
  const { styles: s, colors: c } = useStyles();
  const { height, width } = useWindowDimensions();
  const compact = height < 680 || width < 355;
  const copy = compact ? [s.text, s.smallText] : s.text;
  const [step, setStep] = useState(0);
  const [web, setWeb] = useState(false);
  const [saving, setSaving] = useState(false);
  const last = step === titles.length - 1;

  // The initial page keeps the app's usual double-back exit. In Settings
  // the modal owns the back button, including on the first page.
  useEffect(() => {
    if (replay || step === 0) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!saving) setStep(step - 1);
      return true;
    });
    return () => sub.remove();
  }, [replay, step, saving]);

  async function finish() {
    if (!replay) {
      setSaving(true);
      try {
        await call('finishGuide');
      } catch {
        setSaving(false);
        Alert.alert('Не удалось сохранить выбор', 'Попробуйте ещё раз.');
        return;
      }
    }
    onFinish();
  }
  function network(name: 'wifi' | 'hotspot', label: string) {
    return (
      <Pressable
        accessibilityRole="button"
        style={s.shortcut}
        onPress={() =>
          call(name === 'wifi' ? 'settings' : 'hotspot').catch(() =>
            Alert.alert('Откройте настройки сети в Android'),
          )
        }
      >
        <Icon name={name} color={c.primary} size={20} />
        <Text style={s.shortcutText}>{label}</Text>
      </Pressable>
    );
  }
  const page = (
    <SafeAreaView style={s.page}>
      <StatusBar barStyle={c.light ? 'dark-content' : 'light-content'} />
      <ScrollView key={step} contentContainerStyle={s.scroll}>
        <View style={s.header}>
          {step === 0 ? (
            <View style={s.brand}>
              <Icon name="logo" size={28} color={c.primary} />
              <Text style={s.brandText}>Pysh Chat</Text>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Назад"
              style={s.back}
              disabled={saving}
              onPress={() => setStep(step - 1)}
            >
              <Icon name="back" size={25} color={c.text} />
            </Pressable>
          )}
          {(!last || replay) && (
            <Pressable
              accessibilityRole="button"
              style={s.skip}
              disabled={saving}
              onPress={finish}
            >
              <Text style={s.link}>{replay ? 'Закрыть' : 'Пропустить'}</Text>
            </Pressable>
          )}
        </View>
        <View style={[s.body, compact && s.compact]}>
          <GuideArt step={step} web={web} />
          <View
            style={s.progress}
            accessible
            accessibilityLabel={'Шаг ' + (step + 1) + ' из ' + titles.length}
          >
            {titles.map((title, i) => (
              <View key={title} style={[s.dot, step === i && s.current]} />
            ))}
          </View>
          <Text
            accessibilityRole="header"
            accessibilityLiveRegion="polite"
            style={[s.title, compact && s.smallTitle]}
          >
            {titles[step]}
          </Text>
          {step === 0 ? (
            <>
              <Text style={copy}>
                Подключите все устройства к одной сети Wi-Fi. Интернет не нужен.
              </Text>
              <Text style={copy}>
                Нет роутера? Включите точку доступа на одном телефоне и
                подключите к ней остальные.
              </Text>
              <View style={s.row}>
                {network('wifi', 'Wi-Fi')}
                {network('hotspot', 'Точка доступа')}
              </View>
            </>
          ) : step === 1 ? (
            <>
              <Text style={copy}>
                На одном телефоне нажмите «Создать комнату» и введите название.
              </Text>
              <Text style={copy}>
                Чтобы показать QR-код, нажмите значок человека с плюсом и
                выберите адрес. Сверьте коды заявок и примите участников.
              </Text>
              <Text style={s.note}>
                Если владелец выйдет, связь прервётся у всех.
              </Text>
            </>
          ) : (
            <>
              <View style={s.tabs}>
                {['Телефон', 'Компьютер'].map((title, i) => {
                  const active = web === (i === 1);
                  return (
                    <Pressable
                      key={title}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: active }}
                      onPress={() => setWeb(i === 1)}
                      style={[s.tab, active && s.selected]}
                    >
                      <Text style={[s.shortcutText, active && s.activeText]}>
                        {title}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {web ? (
                <>
                  <Text style={copy}>
                    Владелец включает «Вход через браузер» в приглашении.
                    Откройте ссылку целиком, с https:// и портом.
                  </Text>
                  <Text style={copy}>
                    Сверьте SHA-256 сертификата в браузере и на телефоне
                    владельца. Если отпечатки разные, не входите.
                  </Text>
                </>
              ) : (
                <>
                  <Text style={copy}>
                    Выберите комнату в списке «Комнаты рядом». Если её нет,
                    сканируйте QR-код или введите IP-адрес и порт.
                  </Text>
                  <Text style={copy}>
                    Сверьте код с владельцем и дождитесь одобрения заявки.
                  </Text>
                </>
              )}
            </>
          )}
        </View>
      </ScrollView>
      <View style={s.footer}>
        <Pressable
          accessibilityRole="button"
          disabled={saving}
          style={s.primary}
          onPress={last ? finish : () => setStep(step + 1)}
        >
          <Text style={s.primaryText}>
            {last ? (replay ? 'Готово' : 'Перейти к профилю') : 'Далее'}
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
  return replay ? (
    <Modal
      visible
      onRequestClose={() => (step === 0 ? onFinish() : setStep(step - 1))}
    >
      {page}
    </Modal>
  ) : (
    page
  );
}
const useStyles = themed(c =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: c.page },
    scroll: {
      flexGrow: 1,
      width: '100%',
      maxWidth: 500,
      alignSelf: 'center',
      paddingHorizontal: 22,
    },
    footer: {
      alignSelf: 'center',
      width: '100%',
      maxWidth: 500,
      paddingHorizontal: 22,
      paddingTop: 6,
      paddingBottom: 14,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 58,
    },
    brand: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flexShrink: 1,
    },
    brandText: {
      fontSize: 20,
      fontWeight: '800',
      color: c.text,
      flexShrink: 1,
    },
    back: { width: 48, height: 48, justifyContent: 'center' },
    skip: { minHeight: 48, justifyContent: 'center', paddingLeft: 8 },
    link: { color: c.primary, fontSize: 15, fontWeight: '600' },
    body: {
      flexGrow: 1,
      justifyContent: 'center',
      gap: 16,
      paddingVertical: 20,
    },
    compact: { gap: 8, paddingVertical: 8 },
    smallText: { fontSize: 15, lineHeight: 20 },
    progress: {
      flexDirection: 'row',
      justifyContent: 'center',
      gap: 7,
      marginBottom: 4,
    },
    dot: { height: 7, width: 7, borderRadius: 4, backgroundColor: c.divider },
    current: { width: 23, backgroundColor: c.primary },
    title: {
      fontWeight: '800',
      fontSize: 26,
      color: c.text,
      textAlign: 'center',
    },
    smallTitle: { fontSize: 23 },
    text: { fontSize: 16, lineHeight: 23, color: c.muted, textAlign: 'center' },
    note: {
      fontSize: 15,
      lineHeight: 21,
      color: c.text,
      textAlign: 'center',
      padding: 12,
      backgroundColor: c.iconBackground,
      borderRadius: 14,
    },
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    shortcut: {
      flexDirection: 'row',
      gap: 7,
      alignItems: 'center',
      justifyContent: 'center',
      flexGrow: 1,
      minHeight: 48,
      paddingHorizontal: 12,
      paddingVertical: 10,
      backgroundColor: c.secondary,
      borderRadius: 14,
    },
    shortcutText: {
      fontSize: 15,
      color: c.text,
      fontWeight: '600',
      textAlign: 'center',
      flexShrink: 1,
    },
    tabs: {
      flexDirection: 'row',
      backgroundColor: c.input,
      borderRadius: 16,
      padding: 4,
    },
    tab: {
      flex: 1,
      borderRadius: 12,
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: 5,
      paddingVertical: 9,
    },
    selected: { backgroundColor: c.card },
    activeText: { color: c.primary, fontWeight: '700' },
    primary: { padding: 15, backgroundColor: c.primary, borderRadius: 16 },
    primaryText: {
      color: c.onPrimary,
      fontSize: 17,
      fontWeight: '700',
      textAlign: 'center',
    },
  }),
);
