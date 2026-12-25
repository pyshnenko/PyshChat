import React, { useEffect, useRef } from 'react';
import {
  Alert,
  Animated,
  Appearance,
  AppState,
  Easing,
  Pressable,
  ScrollView,
  TextInput,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  Path,
  Stop,
} from 'react-native-svg';
import { Avatar } from './Avatar';
import { themed } from './theme';
import type { Profile, State, Target } from './types';

const paths = {
  history: 'M3 5v5h5M3.5 10a9 9 0 1 1 1.5 8M12 7v5l3 2',
  logo: 'M4 16l-1 2v-3Q1 14 1 12V7Q1 4 4 4H12Q15 4 15 7V12Q15 15 12 15H6L4 16M18 9h2q3 0 3 3v6q0 2-2 2v2l-3-2h-7q-2 0-2-2',
  moon: 'M21 15A10 10 0 0 1 9 3a10 10 0 1 0 12 12Z',
  sun: 'M18 12a6 6 0 1 1-12 0 6 6 0 1 1 12 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  edit: 'M3 21l1-5L17 3q1-1 2 0l2 2q1 1 0 2L8 20zM15 5l4 4',
  back: 'M20 12H4m7-7-7 7 7 7',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6m0-10v.5',
  refresh:
    'M3 11a9 9 0 0 1 16-5l2 2V3m0 5h-5M21 13a9 9 0 0 1-16 5l-2-2v5m0-5h5',
  plus: 'M4 12h16M12 4v16',
  qr: 'M3 8V5q0-2 2-2h3m8 0h3q2 0 2 2v3m0 8v3q0 2-2 2h-3M8 21H5q-2 0-2-2v-3',
  address:
    'M15.5 5.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M8 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M12 9v2l-7 4m7-4 7 4',
  next: 'M9 5l7 7-7 7',
  wifi: 'M1 8Q12-1 23 8M4 12Q12 5 20 12M8 16q4-4 8 0M11 20q1-1 2 0',
  hotspot:
    'M12 10v12M14 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0M7 4q-4 4 0 9M17 4q4 4 0 9M4 1q-6 7 0 15M20 1q6 7 0 15',
};
function Icon({
  name,
  color,
  size = 22,
}: {
  name: keyof typeof paths;
  color: string;
  size?: number;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d={paths[name]}
        fill="none"
        stroke={color}
        strokeWidth={name === 'logo' ? 2 : 1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
function Radar({ size }: { size: number }) {
  const { colors: c, styles: s } = useStyles();
  const angle = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(angle, {
        toValue: 1,
        duration: 4000,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    const sync = () => {
      if (AppState.currentState === 'active') loop.start();
      else {
        loop.stop();
        loop.reset();
      }
    };
    sync();
    const listener = AppState.addEventListener('change', sync);
    return () => {
      listener.remove();
      loop.stop();
    };
  }, [angle]);
  return (
    <View style={{ width: size, height: size }} accessible={false}>
      <Svg width={size} height={size} viewBox="0 0 140 140">
        {[68, 50, 33].map(r => (
          <Circle
            key={r}
            cx={70}
            cy={70}
            r={r}
            stroke="#28CFA8"
            strokeOpacity={0.45}
            strokeWidth={0.8}
            fill="#3DE6BA"
            fillOpacity={0.045}
          />
        ))}
        {[
          [35, 31],
          [121, 77],
          [35, 107],
        ].map(([x, y]) => (
          <Circle
            key={y}
            cx={x}
            cy={y}
            r={4}
            fill={c.light ? '#00AC8F' : c.primary}
            stroke={c.page}
            strokeWidth={1.5}
          />
        ))}
        <Path
          d="M58 80L55 87L64 83C86 89 95 61 74 56C60 53 49 67 58 80Z"
          stroke={c.primary}
          strokeWidth={2}
          fill="none"
          strokeLinejoin="round"
        />
        {[62, 70, 78].map(x => (
          <Circle key={x} cx={x} cy={69} r={1.7} fill={c.primary} />
        ))}
      </Svg>
      <Animated.View
        style={[
          s.beam,
          {
            transform: [
              {
                rotate: angle.interpolate({
                  inputRange: [0, 1],
                  outputRange: ['0deg', '360deg'],
                }),
              },
            ],
          },
        ]}
      >
        <Svg width={size} height={size} viewBox="0 0 140 140">
          <Defs>
            <LinearGradient id="sweep" x1="0%" y1="0%" x2="90%" y2="45%">
              <Stop offset="0" stopColor="#2CEBB8" stopOpacity={0} />
              <Stop offset="1" stopColor="#2CEBB8" stopOpacity={0.48} />
            </LinearGradient>
          </Defs>
          <Path
            d="M70 2A68 68 0 0 1 121 25L82 59A16 16 0 0 0 70 54Z"
            fill="url(#sweep)"
          />
        </Svg>
      </Animated.View>
    </View>
  );
}
export function Lobby({
  history,
  profile,
  state,
  edit,
  create,
  manual,
  run,
  join,
  address,
}: {
  profile: Profile;
  history?: () => void;
  state: State;
  edit: () => void;
  create: () => void;
  manual: () => void;
  run: (action: string) => void;
  join: (t: Target) => void;
  address: string;
}) {
  const { colors: c, styles: s } = useStyles();
  const { width } = useWindowDimensions();
  const radar = Math.min(104, Math.max(94, width - 256));
  const scanning = state.info === 'Поиск комнат в локальной сети';
  const chooseTheme = () =>
    Alert.alert(
      'Тема оформления',
      undefined,
      [
        {
          text: 'Системная',
          onPress: () => Appearance.setColorScheme('unspecified'),
        },
        { text: 'Светлая', onPress: () => Appearance.setColorScheme('light') },
        { text: 'Тёмная', onPress: () => Appearance.setColorScheme('dark') },
      ],
      { cancelable: true },
    );
  return (
    <>
      <View style={s.top}>
        <Icon name="logo" color={c.primary} size={31} />
        <Text style={s.brand}>Pysh Chat</Text>
        {history ? (
          <Pressable
            style={s.action}
            accessibilityLabel="История переписки"
            accessibilityRole="button"
            onPress={history}
          >
            <Icon name="history" color={c.text} size={24} />
          </Pressable>
        ) : null}
        <Pressable
          style={s.action}
          accessibilityRole="button"
          accessibilityLabel="Тема оформления"
          onPress={chooseTheme}
        >
          <Icon name={c.light ? 'moon' : 'sun'} color={c.text} size={25} />
        </Pressable>
      </View>
      <Pressable
        style={[s.profile, !!history && s.tight]}
        accessibilityRole="button"
        accessibilityLabel="Изменить профиль"
        onPress={edit}
      >
        <Avatar
          name={profile.name}
          photo={profile.photo}
          size={history ? 40 : 48}
        />
        <View style={s.fill}>
          <Text numberOfLines={1} style={s.bold}>
            {profile.name}
          </Text>
          <Text numberOfLines={1} style={s.muted}>
            @{profile.login}
          </Text>
        </View>
        <View style={s.action}>
          <Icon name="edit" color={c.text} />
        </View>
      </Pressable>
      <View style={s.top}>
        <Text style={s.heading}>Комнаты рядом</Text>
        <Pressable
          style={s.action}
          accessibilityRole="button"
          accessibilityLabel="Обновить поиск"
          onPress={() => run('scan')}
        >
          <Icon name="refresh" color={c.text} size={24} />
        </Pressable>
      </View>
      {state.rooms?.length
        ? state.rooms.map(t => (
            <Pressable
              key={t.host + ':' + t.port}
              accessibilityRole="button"
              style={s.room}
              onPress={() => join(t)}
            >
              <Icon name="logo" color={c.primary} />
              <Text style={s.title}>
                {t.title} · {t.host}
              </Text>
              <Icon name="next" color={c.muted} />
            </Pressable>
          ))
        : null}
      {!state.rooms?.length || !scanning ? (
        <Text style={s.status}>
          {scanning
            ? 'Ищем комнаты в сети…'
            : state.info || 'Подготовка поиска…'}
        </Text>
      ) : null}
      <View style={s.card}>
        <Text style={s.bold}>По приглашению</Text>
        <View style={s.row}>
          {scanning && !state.rooms?.length ? <Radar size={radar} /> : null}
          <View style={s.fill}>
            <Pressable
              style={s.option}
              accessibilityRole="button"
              accessibilityLabel="Сканировать QR-код"
              onPress={() => run('camera')}
            >
              <Icon name="qr" color={c.primary} size={20} />
              <Text style={s.title}>
                {width < 395 ? 'Сканировать QR' : 'Сканировать QR-код'}
              </Text>
              {width >= 350 ? (
                <Icon name="next" color={c.muted} size={15} />
              ) : null}
            </Pressable>
            <Pressable
              style={[s.option, s.divider]}
              accessibilityRole="button"
              accessibilityLabel="Ввести адрес вручную"
              onPress={manual}
            >
              <Icon name="address" color={c.primary} size={20} />
              <View style={s.fill}>
                <Text style={s.item}>
                  {width < 420 ? 'Ввести вручную' : 'Ввести адрес вручную'}
                </Text>
                <Text numberOfLines={1} style={s.address}>
                  {address || '192.168.1.10:48573'}
                </Text>
              </View>
              {width >= 350 ? (
                <Icon name="next" color={c.muted} size={15} />
              ) : null}
            </Pressable>
          </View>
        </View>
        {state.invite ? (
          <Pressable
            style={[s.option, s.divider]}
            accessibilityRole="button"
            onPress={() => join(state.invite!)}
          >
            <Text style={s.title}>Войти · {state.invite.host}</Text>
          </Pressable>
        ) : null}
      </View>
      <Pressable accessibilityRole="button" style={s.create} onPress={create}>
        <Icon name="plus" color={c.onPrimary} size={24} />
        <Text style={s.createText}>Создать комнату</Text>
      </Pressable>
      <View style={[s.hint, !!history && s.tightHint]}>
        <Icon name="wifi" size={26} color={c.light ? c.primary : c.text} />
        <Text style={[s.fill, s.muted]}>
          {history
            ? 'Одна сеть Wi-Fi · Без интернета'
            : 'Подключитесь к одной сети Wi-Fi.\nИнтернет не нужен.'}
        </Text>
      </View>
      <View style={s.buttons}>
        <Pressable
          accessibilityRole="button"
          style={s.secondary}
          onPress={() => run('settings')}
        >
          <Icon name="wifi" color={c.text} />
          <Text style={s.item}>Wi-Fi</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          style={s.secondary}
          onPress={() => run('hotspot')}
        >
          {width >= 350 ? <Icon name="hotspot" color={c.text} /> : null}
          <Text style={s.item}>Точка доступа</Text>
        </Pressable>
      </View>
    </>
  );
}
export function NewRoom({
  back,
  title,
  setTitle,
  create,
}: {
  back: () => void;
  title: string;
  setTitle: (v: string) => void;
  create: () => void;
}) {
  const { styles: s, colors: c } = useStyles();
  const [compact, setCompact] = React.useState(false);
  return (
    <View
      style={s.creation}
      onLayout={e => setCompact(e.nativeEvent.layout.height < 350)}
    >
      <ScrollView keyboardShouldPersistTaps="handled">
        <View style={s.row}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Назад"
            style={[s.icon, s.back]}
            onPress={back}
          >
            <Icon name="back" size={25} color={c.text} />
          </Pressable>
          <Text style={s.newHeading}>Новая комната</Text>
        </View>
        <Text style={[s.label, compact && s.compactLabel]}>
          Название комнаты
        </Text>
        <TextInput
          accessibilityLabel="Название комнаты"
          style={[s.input, compact && s.compactInput]}
          cursorColor={c.accent}
          selectionColor={c.accent + '40'}
          value={title}
          onChangeText={setTitle}
          maxLength={40}
          returnKeyType="done"
        />
        <View style={[s.note, compact && s.compactNote]}>
          <Icon name="info" color={c.accent} size={20} />
          <Text style={[s.noteText, compact && s.compactText]}>
            Этот телефон ведёт комнату. Если вы выйдете, связь прервётся у всех
          </Text>
        </View>
      </ScrollView>
      <View style={s.bottom}>
        <Pressable
          accessibilityRole="button"
          style={({ pressed }) => [s.primary, pressed && s.pressed]}
          onPress={create}
        >
          <Text style={s.primaryText}>Создать комнату</Text>
        </Pressable>
      </View>
    </View>
  );
}

const useStyles = themed(c =>
  StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    icon: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    newHeading: {
      fontWeight: '800',
      fontSize: 26,
      color: c.text,
      letterSpacing: -0.6,
      flexShrink: 1,
    },
    primary: {
      minHeight: 52,
      padding: 12,
      borderRadius: 15,
      backgroundColor: c.primary,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 9,
    },
    primaryText: {
      color: c.onPrimary,
      fontSize: 17,
      fontWeight: '700',
      flexShrink: 1,
    },
    pressed: { opacity: 0.7 },
    back: { marginLeft: -10 },
    label: {
      color: c.text,
      fontWeight: '600',
      fontSize: 15,
      marginTop: 26,
      marginBottom: 8,
    },
    input: {
      color: c.text,
      fontSize: 17,
      paddingHorizontal: 14,
      paddingVertical: 12,
      minHeight: 52,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: c.divider,
      backgroundColor: c.surface,
    },
    note: {
      flexDirection: 'row',
      gap: 10,
      backgroundColor: c.iconBackground,
      padding: 13,
      borderRadius: 12,
      marginTop: 14,
    },
    noteText: { flex: 1, fontSize: 14, lineHeight: 20, color: c.text },
    creation: {
      flex: 1,
      width: '100%',
      maxWidth: 560,
      alignSelf: 'center',
      paddingTop: 6,
    },
    compactLabel: { marginTop: 4, marginBottom: 4 },
    compactInput: { minHeight: 44, paddingVertical: 7 },
    compactNote: { marginTop: 6, padding: 8 },
    compactText: { lineHeight: 18 },
    bottom: { paddingTop: 8, paddingBottom: 12 },
    beam: { ...StyleSheet.absoluteFill },
    fill: { flex: 1 },
    top: { flexDirection: 'row', alignItems: 'center', paddingLeft: 6, gap: 8 },
    brand: { flex: 1, color: c.text, fontSize: 21, fontWeight: '900' },
    action: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: -4,
    },
    profile: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingLeft: 6,
      gap: 13,
      marginVertical: 6,
    },
    heading: {
      flex: 1,
      fontSize: 26,
      fontWeight: '900',
      color: c.text,
      letterSpacing: -0.6,
    },
    bold: { fontWeight: '700', fontSize: 17, color: c.text },
    muted: { color: c.muted, fontSize: 14, lineHeight: 20 },
    address: { fontSize: 12, color: c.muted },
    status: { fontSize: 14, color: c.muted, marginLeft: 6, marginBottom: 6 },
    create: {
      flexDirection: 'row',
      gap: 12,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 50,
      borderRadius: 15,
    },
    createText: { fontWeight: '700', color: c.onPrimary, fontSize: 17 },
    card: {
      backgroundColor: c.card,
      borderRadius: 16,
      marginBottom: 12,
      paddingHorizontal: 10,
      paddingTop: 12,
      paddingBottom: 5,
      borderWidth: 1,
      borderColor: c.divider + '80',
      elevation: c.light ? 3 : 0,
      shadowColor: '#35485F',
    },
    option: {
      flexDirection: 'row',
      gap: 7,
      minHeight: 52,
      alignItems: 'center',
      paddingVertical: 6,
    },
    divider: { borderTopWidth: 1, borderColor: c.divider },

    title: { flex: 1, fontSize: 15, color: c.text, fontWeight: '600' },
    item: { fontSize: 15, color: c.text, fontWeight: '600', flexShrink: 1 },
    room: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: 16,
      borderRadius: 16,
      backgroundColor: c.card,
      gap: 12,
      marginBottom: 12,
    },
    tight: { marginVertical: 0 },
    tightHint: { marginVertical: 5, paddingHorizontal: 0, gap: 6 },
    hint: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 15,
      paddingHorizontal: 10,
      marginVertical: 10,
    },
    buttons: { flexDirection: 'row', gap: 10 },
    secondary: {
      flex: 1,
      minHeight: 50,
      flexDirection: 'row',
      gap: 9,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 6,
      backgroundColor: c.secondary,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.light ? c.secondary : c.divider,
    },
  }),
);
