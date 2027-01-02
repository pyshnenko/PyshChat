import { CallScreen, useAndroidCalls } from './src/CallScreen';
import { Preferences, Settings, useOptions } from './src/Settings';
import { Archive } from './src/Archive';
import { UpdatePanel } from './src/UpdatePanel';
import { ConnectionGuide } from './src/ConnectionGuide';
import { Lobby, NewRoom } from './src/Lobby';
import { themed } from './src/theme';
import { Avatar } from './src/Avatar';
import { initialScreen, validLogin } from './src/profile';
import type { Profile } from './src/types';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  AppState,
  BackHandler,
  ToastAndroid,
  useWindowDimensions,
  Keyboard,
  KeyboardAvoidingView,
  Image,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  StatusBar,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { RoomHeader, RoomInfo } from './src/RoomHeader';
import { routeLabel } from './src/direct';
import { ChatList } from './src/ChatList';
import { ChatThread } from './src/ChatThread';
import { formatSize, parseAddress } from './address';

import type { Guest, State, Target } from './src/types';
import { call } from './src/runtime';
function Button({
  label,
  onPress,
  subtle = false,
}: {
  label: string;
  onPress: () => void;
  subtle?: boolean;
}) {
  const { styles: s } = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        subtle && s.subtle,
        pressed && s.pressed,
      ]}
    >
      <Text style={subtle ? s.label : s.primaryLabel}>{label}</Text>
    </Pressable>
  );
}
function Request({
  guest,
  decide,
}: {
  guest: Guest;
  decide: (accept: boolean, remember: boolean) => void;
}) {
  const { styles: s } = useStyles();
  const [remember, set] = useState(false);
  return (
    <View style={s.card}>
      <View style={s.row}>
        <Avatar name={guest.name} photo={guest.photo} />
        <View style={s.fill}>
          <Text style={s.label}>
            {guest.name}
            {guest.login ? ' @' + guest.login : ''}
          </Text>
          <Text style={s.text}>Код: {guest.code}</Text>
        </View>
      </View>
      {guest.browser ? (
        <Text style={s.text}>Браузер · разовый доступ</Text>
      ) : (
        <View style={s.row}>
          <Text style={s.text}>Запомнить устройство</Text>
          <Switch value={remember} onValueChange={set} />
        </View>
      )}
      <View style={s.row}>
        <Button label="Принять" onPress={() => decide(true, remember)} />
        <Button subtle label="Отклонить" onPress={() => decide(false, false)} />
      </View>
    </View>
  );
}
function Chat() {
  const [settings, configure] = useState(false);
  const { options, locked } = useOptions();
  const compactLobby = useWindowDimensions().height < 660;
  const [state, set] = useState<State>({});
  const [saved, setSaved] = useState<Profile>();
  const [name, setName] = useState('');
  const [login, setLogin] = useState('');
  const [photo, setPhoto] = useState<string>();
  const [busy, setBusy] = useState(false);
  function fillProfile(p: Profile) {
    setName(p.name);
    setLogin(p.login);
    setPhoto(p.photo);
  }
  const [title, setTitle] = useState('Рабочая группа');
  const [address, setAddress] = useState('');
  const [found, locate] = useState<{ session: string; row: number }>();
  const [archive, setArchive] = useState<
    false | true | { archive: string; title: string; showMedia?: boolean }
  >(false);
  const [selected, select] = useState<string | null>('');
  function navigate(peer: string | null) {
    Keyboard.dismiss();
    toggle(false);
    report('');
    select(peer);
    if (peer && !state.session?.dialogs?.[peer])
      run('dialog', { peerId: peer });
  }
  const [screen, show] = useState<
    'loading' | 'guide' | 'name' | 'rooms' | 'create' | 'manual'
  >('loading');
  const [details, toggle] = useState<'invite' | 'info' | 'alerts' | false>(
    false,
  );
  const admitted = state.session?.admitted;
  useEffect(() => {
    let lastBack = -Infinity;
    const reset = AppState.addEventListener('change', () => {
      lastBack = -Infinity;
    });
    const handler = BackHandler.addEventListener('hardwareBackPress', () => {
      if (details) toggle(false);
      else if (admitted && selected !== null) navigateBack();
      else if (
        admitted === undefined &&
        (screen === 'manual' ||
          screen === 'create' ||
          (screen === 'name' && saved))
      ) {
        if (saved) fillProfile(saved);
        report('');
        show('rooms');
      } else {
        const now = Date.now();
        if (now - lastBack < 2000) {
          lastBack = -Infinity;
          return false;
        }
        lastBack = now;
        ToastAndroid.show(
          'Нажмите «Назад» ещё раз для выхода',
          ToastAndroid.SHORT,
        );
      }
      return true;
    });
    function navigateBack() {
      Keyboard.dismiss();
      select(null);
    }
    return () => {
      handler.remove();
      reset.remove();
    };
  }, [details, selected, admitted, screen, saved]);
  const [image, qr] = useState<string>();
  const [error, report] = useState('');

  useEffect(() => {
    let alive = true;
    call('profile')
      .then(result => {
        if (!alive) return;
        show(initialScreen(result));
        if (!result.profile) return;
        setSaved(result.profile);
        fillProfile(result.profile);
        return call('scan');
      })
      .catch(e => {
        if (alive) {
          report(String(e));
          show('name');
        }
      });
    return () => {
      alive = false;
    };
  }, []);
  async function choosePhoto() {
    setBusy(true);
    try {
      const result = await call('choosePhoto');
      if (result.photo) setPhoto(result.photo);
    } catch (e) {
      report(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function saveProfile() {
    const profile = {
      name: name.trim(),
      login: login.trim().replace(/^@/, ''),
      photo,
    };
    if (!profile.name) return report('Введите имя');
    if (!validLogin(profile.login))
      return report('Логин: от 1 до 32 латинских букв, цифр или знаков _');
    setBusy(true);
    try {
      await call('saveProfile', profile);
      setSaved(profile);
      fillProfile(profile);
      show('rooms');
      await run('scan');
    } catch (e) {
      report(String(e));
    } finally {
      setBusy(false);
    }
  }
  const room = state.session;
  const move = room?.handover;
  const offered =
    move && move.phase === 'offer' && move.target === room?.deviceId
      ? move.id
      : undefined;
  useEffect(() => {
    if (offered) Keyboard.dismiss();
  }, [offered]);
  const transfer = (action: string, target?: string) =>
    run('handover', {
      action,
      target,
      session: room?.session,
      owner: room?.ownerId,
      id: move?.id,
    });
  const lastOwner = React.useRef<string | undefined>(undefined);
  useEffect(() => {
    if (
      room?.ownerId &&
      lastOwner.current &&
      lastOwner.current !== room.ownerId
    ) {
      toggle(false);
      qr(undefined);
    }
    lastOwner.current = room?.ownerId;
  }, [room?.ownerId]);
  const phone = useAndroidCalls(state, locked, text =>
    ToastAndroid.show(text, ToastAndroid.LONG),
  );
  const { styles: s, colors } = useStyles();

  const active =
    selected === null
      ? undefined
      : selected === ''
      ? room
      : room?.dialogs?.[selected];
  const inChat = room?.admitted && !details && !!active;
  const privatePeer = selected
    ? room?.members?.find(m => m.id === selected)
    : undefined;
  const channel = (action: string, data: object = {}) =>
    run(action, { ...data, peerId: selected ?? '' });
  const hadSession = React.useRef(false);
  useEffect(() => {
    if (!state.session?.session) {
      if (hadSession.current) {
        // The service notification can end a session without a React action.
        show('rooms');
        qr(undefined);
        call('scan').catch(e => report(String(e)));
      }
      select('');
      toggle(false);
    }
    hadSession.current = !!state.session?.session;
  }, [state.session?.session]);
  const light = colors.light;
  async function run(action: string, data: object = {}) {
    try {
      report('');
      if (
        (action === 'host' || action === 'join' || action === 'restore') &&
        Number(Platform.Version) >= 33
      ) {
        await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
        );
      }
      if (action === 'local') {
        const permissions =
          Number(Platform.Version) >= 33
            ? [PermissionsAndroid.PERMISSIONS.NEARBY_WIFI_DEVICES]
            : [
                PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
                PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
              ];
        const grants = await PermissionsAndroid.requestMultiple(permissions);
        if (Object.values(grants).some(x => x !== 'granted')) {
          report('Нет разрешения. Включите точку доступа в настройках.');
          return false;
        }
      }
      const result = await call(action, data);
      if (action === 'host')
        ToastAndroid.show(
          'Пригласить по QR: нажмите значок участника с плюсом вверху',
          ToastAndroid.LONG,
        );
      if (action === 'qr') qr(result.image);

      if (action === 'discard') {
        toggle(false);
        select('');
        qr(undefined);
        show('rooms');
        await call('scan');
      }
    } catch (e) {
      report(String(e));
      return false;
    }
    // A failed refresh must not make an already committed send look unsent.
    // The next poll will pick up the new state.
    try {
      set(await call('state', { selected: selected ?? 'list' }));
    } catch (e) {
      report(String(e));
    }
    return true;
  }
  useEffect(() => {
    let alive = true;
    async function poll() {
      if (AppState.currentState === 'active') {
        try {
          const next = await call('state', {
            selected: selected ?? 'list',
            poll: true,
          });
          const target = next.peerId;
          if (alive) {
            if (target !== undefined) {
              setArchive(false);
              Keyboard.dismiss();
              toggle(false);
              select(target);
            }
            set(next);
            if (next.notice) report(next.notice);
          }
        } catch (e) {
          if (alive) report(String(e));
        }
      }
      if (alive) setTimeout(poll, 800);
    }
    poll();
    return () => {
      alive = false;
    };
  }, [selected]);
  const [dismissedBattery, dismissBattery] = useState('');
  const disconnected =
    room &&
    ['reconnecting', 'discovering', 'offline'].includes(room.phase ?? '');
  const lobby =
    !state.recovery && !room && (screen === 'rooms' || screen === 'create');
  const join = (target: Target) => run('join', { ...target, name });
  if (screen === 'guide' && !room && !state.recovery) {
    return <ConnectionGuide onFinish={() => show('name')} />;
  }
  const field = {
    style: s.input,
    placeholderTextColor: colors.placeholder,
    cursorColor: colors.accent,
    selectionColor: colors.accent + '40',
  };
  const network = (
    <View style={s.card}>
      <Text style={s.text}>
        Сначала подключитесь к одному Wi-Fi. Интернет не нужен. Если сервер
        недоступен, на одном телефоне включите точку доступа, на остальных
        выберите её в Wi-Fi.
      </Text>
      <View style={s.row}>
        <Button subtle label="Wi-Fi" onPress={() => run('settings')} />
        <Button subtle label="Точка доступа" onPress={() => run('hotspot')} />
      </View>
      {room?.hosting && Number(Platform.Version) >= 26 ? (
        <>
          <Button
            subtle
            label="Запустить локальную сеть"
            onPress={() => run('local')}
          />
          <Text selectable style={s.text}>
            {room.hotspot}
          </Text>
        </>
      ) : null}
    </View>
  );
  const trusted = state.trusted?.map(t => (
    <Button
      key={t.key}
      subtle
      label={
        'Забыть · ' +
        (t.key.startsWith('guest:') ? t.value : t.value.slice(0, 12))
      }
      onPress={() =>
        Alert.alert('Отозвать доверие?', t.value, [
          { text: 'Отмена' },
          { text: 'Забыть', onPress: () => run('forget', t) },
        ])
      }
    />
  ));
  return (
    <View style={s.viewport}>
      <CallScreen
        {...phone}
        name={room?.members?.find(m => m.id === phone.view?.peer)?.name}
      />
      {settings && (
        <Settings trusted={trusted} close={() => configure(false)} />
      )}
      {archive ? (
        <Archive
          initial={archive === true ? undefined : archive}
          jump={
            archive !== true && active && archive.archive === active.archive
              ? row => {
                  setArchive(false);
                  toggle(false);
                  locate({ session: active.session, row });
                }
              : undefined
          }
          close={() => setArchive(false)}
        />
      ) : null}
      <StatusBar barStyle={light ? 'dark-content' : 'light-content'} />
      {inChat && options.wall ? (
        <Image
          accessible={false}
          fadeDuration={0}
          source={
            light
              ? require('./assets/chat_light.webp')
              : require('./assets/chat_dark.webp')
          }
          resizeMode="cover"
          style={s.wallpaper}
        />
      ) : null}
      <KeyboardAvoidingView style={s.fill} behavior="padding">
        <SafeAreaView style={[s.page, lobby && s.lobbyPage]}>
          {room ? (
            <RoomHeader
              dial={
                inChat &&
                privatePeer?.online &&
                !privatePeer.noDM &&
                active?.admitted
                  ? video => phone.calls.dial(privatePeer.id, video)
                  : undefined
              }
              search={
                inChat && active?.archive
                  ? () => {
                      Keyboard.dismiss();
                      setArchive({
                        archive: active.archive!,
                        title: active.title,
                      });
                    }
                  : undefined
              }
              list={room.admitted && selected === null}
              peer={
                room.admitted && selected
                  ? privatePeer?.name ?? 'Личный чат'
                  : undefined
              }
              route={disconnected ? room.status : routeLabel(active?.route)}
              unread={
                Object.values(room.dialogs ?? {}).some(
                  d => d.unread && d.peerId !== selected,
                ) || !!(selected && room.unread)
              }
              back={() => {
                if (details) toggle(false);
                else navigate(null);
              }}
              room={room}
              leave={() => run('stop')}
              alerts={() => {
                Keyboard.dismiss();
                toggle(details === 'alerts' ? false : 'alerts');
              }}
              info={() => {
                Keyboard.dismiss();
                toggle(details === 'info' ? false : 'info');
              }}
              invite={() => {
                Keyboard.dismiss();
                toggle(details === 'invite' ? false : 'invite');
              }}
            />
          ) : lobby ? null : (
            <Text style={s.brand}>PYSH CHAT</Text>
          )}
          {error ? <Text style={s.warn}>{error}</Text> : null}
          {room ? (
            <>
              {room.hosting &&
              state.battery !== undefined &&
              state.battery >= 0 &&
              state.battery <= 15 &&
              dismissedBattery !== room.session ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => dismissBattery(room.session)}
                >
                  <Text style={s.warn}>
                    Заряд {state.battery}%. Подключите телефон к питанию, иначе
                    комната отключится у всех. ×
                  </Text>
                </Pressable>
              ) : null}
              {disconnected ? (
                <View style={s.row}>
                  <Text style={[s.label, s.fill]}>
                    {room.admitted
                      ? 'Нет связи. Сообщения останутся в очереди.'
                      : 'Ищем соединение с владельцем.'}
                  </Text>
                  <Button
                    subtle
                    label="Повторить"
                    onPress={() => run('retry')}
                  />
                </View>
              ) : null}
              {room.error ? <Text style={s.warn}>{room.error}</Text> : null}
              {move && room.admitted ? (
                <View style={s.card}>
                  {offered ? (
                    <>
                      <Text style={s.label}>Принять управление комнатой?</Text>
                      {room.handoverNotice ? (
                        <Text style={s.warn}>{room.handoverNotice}</Text>
                      ) : null}
                      <Text style={s.text}>
                        Этот телефон будет обслуживать комнату и принимать
                        заявки.
                        {move.bytes
                          ? ' Недостающие файлы загрузятся по локальной сети. Всего вложений: ' +
                            formatSize(move.bytes) +
                            '.'
                          : ''}
                      </Text>
                      <View style={s.row}>
                        <Button
                          label="Принять"
                          onPress={() => transfer('accept')}
                        />
                        <Button
                          label="Отказаться"
                          subtle
                          onPress={() => transfer('decline')}
                        />
                      </View>
                    </>
                  ) : (
                    <View style={s.row}>
                      <Text style={[s.label, s.fill]}>
                        {move.phase === 'offer'
                          ? 'Ожидаем согласия: ' +
                            (room.members.find(m => m.id === move.target)
                              ?.name ?? 'участник') +
                            '…'
                          : move.phase === 'preparing'
                          ? 'Проверяем историю и вложения…'
                          : move.phase === 'switching'
                          ? 'Переключаем сервер…'
                          : 'Проверяем связь с новым сервером…'}
                      </Text>
                      {room.hosting ? (
                        <Button
                          label="Отменить"
                          subtle
                          onPress={() => transfer('cancel')}
                        />
                      ) : null}
                    </View>
                  )}
                </View>
              ) : room.handoverNotice ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => transfer('dismiss')}
                >
                  <Text style={s.text}>{room.handoverNotice} ×</Text>
                </Pressable>
              ) : null}
              {room.phase === 'closed' ||
              room.phase === 'securityError' ||
              room.phase === 'rejected' ? (
                <View style={s.card}>
                  <Text style={s.text}>{room.status}</Text>
                  <Text style={s.label}>
                    {room.phase === 'closed'
                      ? 'Чтобы продолжить общение, войдите в новую комнату.'
                      : room.phase === 'securityError'
                      ? 'Подключение остановлено. Сверьте ключ с владельцем, прежде чем подключаться снова.'
                      : 'Для повторного входа отправьте новую заявку владельцу.'}
                  </Text>
                  <Button label="К списку комнат" onPress={() => run('stop')} />
                </View>
              ) : !room.admitted ? (
                <ScrollView contentContainerStyle={s.stack}>
                  <Text style={s.label}>Код для сверки: {room.code}</Text>
                  <Text style={s.text}>
                    Сравните код с владельцем до одобрения. Для новой заявки
                    выйдите и выберите комнату снова.
                  </Text>
                  {network}
                </ScrollView>
              ) : (
                <>
                  {details ? (
                    <ScrollView contentContainerStyle={s.stack}>
                      {details === 'alerts' && state.alerts ? (
                        <>
                          <Text style={s.brand}>Уведомления</Text>
                          {(
                            [
                              ...(active
                                ? [
                                    [
                                      'muted',
                                      'Отключить для «' + active.title + '»',
                                      !!active.muted,
                                    ] as const,
                                  ]
                                : []),
                              ['sound', 'Звук', state.alerts.sound],
                              ['vibrate', 'Вибрация', state.alerts.vibrate],
                              [
                                'private',
                                'Скрывать на экране блокировки',
                                state.alerts.private,
                              ],
                            ] as const
                          ).map(([option, label, value]) => (
                            <View key={option} style={s.row}>
                              <Text style={[s.text, s.fill]}>{label}</Text>
                              <Switch
                                accessibilityLabel={label}
                                value={value}
                                onValueChange={v => {
                                  run('configureAlerts', {
                                    option,
                                    value: v,
                                    peerId: selected ?? '',
                                  });
                                }}
                              />
                            </View>
                          ))}
                          <Text style={s.label}>
                            {state.alerts.enabled
                              ? 'Звук, вибрация и приватность действуют для всех чатов. Настройки Android имеют приоритет.'
                              : 'Уведомления отключены в Android.'}
                          </Text>
                          <Button
                            subtle
                            label="Настройки Android"
                            onPress={() => run('systemAlerts')}
                          />
                        </>
                      ) : details === 'info' ? (
                        <>
                          {active?.securityCode && (
                            <View style={s.stack}>
                              <Text style={s.brand}>Код безопасности</Text>
                              <Text selectable style={s.text}>
                                {active.securityCode}
                              </Text>
                              <Text style={s.text}>
                                Сравните код лично с собеседником. Если коды
                                отличаются, не отправляйте сообщения.
                              </Text>
                            </View>
                          )}
                          {(active ?? room).archive ? (
                            <Button
                              label="Поиск · Медиа, документы и ссылки"
                              onPress={() =>
                                setArchive({
                                  archive: (active ?? room).archive!,
                                  title: (active ?? room).title,
                                })
                              }
                            />
                          ) : null}
                          {!selected ? (
                            <RoomInfo
                              room={room}
                              transfer={id => transfer('offer', id)}
                              remove={id =>
                                run('removeMember', {
                                  session: room.session,
                                  id,
                                })
                              }
                            />
                          ) : null}
                        </>
                      ) : (
                        <>
                          <Text style={s.text}>{state.info}</Text>
                          <Text style={s.label}>Для приложения Android</Text>
                          <Text style={s.text}>
                            Выберите адрес для QR. Не вводите его в браузере.
                            Для постоянной связи подтвердите «Запомнить
                            устройство» при приёме заявки.
                          </Text>
                          {state.addresses?.map(host => (
                            <Button
                              key={host}
                              label={host + ':' + room.port}
                              onPress={() => run('qr', { host })}
                            />
                          ))}
                          {image ? (
                            <Image source={{ uri: image }} style={s.qr} />
                          ) : null}
                          <View style={s.card}>
                            <View style={s.row}>
                              <Text style={[s.label, s.fill]}>
                                Вход через браузер
                              </Text>
                              <Switch
                                accessibilityLabel="Вход через браузер"
                                value={!!room.webPort}
                                onValueChange={enabled => {
                                  run('web', { enabled });
                                }}
                              />
                            </View>
                            {room.webPort ? (
                              <>
                                <Text style={s.text}>
                                  Для компьютера · откройте ссылку целиком,
                                  включая https:// и порт:
                                </Text>
                                {state.addresses?.map(host => (
                                  <Text selectable key={host} style={s.label}>
                                    {'https://' + host + ':' + room.webPort}
                                  </Text>
                                ))}
                                <Text style={s.text}>
                                  Сертификат локальный. Перед входом сравните
                                  его SHA-256 в браузере с отпечатком ниже. Если
                                  они отличаются, не подключайтесь.
                                </Text>
                                <Text selectable style={s.text}>
                                  {room.webFingerprint}
                                </Text>
                                <Text style={s.text}>
                                  Вернитесь в чат и сверьте код заявки.
                                  Отключение закроет все веб-сеансы.
                                </Text>
                              </>
                            ) : (
                              <Text style={s.text}>
                                Чат в браузере без установки на компьютер.
                                Только для этой комнаты.
                              </Text>
                            )}
                          </View>
                          {trusted}
                          {network}
                        </>
                      )}
                      <Button
                        label={
                          selected === null ? 'К списку чатов' : 'К переписке'
                        }
                        onPress={() => toggle(false)}
                      />
                    </ScrollView>
                  ) : (
                    <>
                      {room.pending?.length ? (
                        <ScrollView style={s.requests}>
                          {room.pending.map(g => (
                            <Request
                              key={g.id}
                              guest={g}
                              decide={(accept, remember) =>
                                run('decide', {
                                  id: g.id,
                                  attempt: g.attempt,
                                  accept,
                                  remember,
                                })
                              }
                            />
                          ))}
                        </ScrollView>
                      ) : null}
                      {selected === null ? (
                        <ChatList room={room} open={navigate} />
                      ) : !active ? (
                        <View style={s.card}>
                          <Text style={s.label}>
                            {privatePeer
                              ? 'Подключение…'
                              : 'Участник недоступен'}
                          </Text>
                          <Button
                            label="К списку чатов"
                            onPress={() => navigate(null)}
                          />
                        </View>
                      ) : (
                        <>
                          {selected && active.error ? (
                            <Text style={s.warn}>{active.error}</Text>
                          ) : null}
                          <ChatThread
                            dial={
                              privatePeer?.online && !privatePeer.noDM
                                ? video =>
                                    phone.calls.dial(privatePeer.id, video)
                                : undefined
                            }
                            key={active.session}
                            found={
                              found?.session === active.session
                                ? found
                                : undefined
                            }
                            locate={locate}
                            covered={!!archive || !!phone.view}
                            room={active}
                            group={room}
                            run={channel}
                            media={() =>
                              active.archive &&
                              setArchive({
                                archive: active.archive,
                                title: active.title,
                                showMedia: true,
                              })
                            }
                          />
                        </>
                      )}
                    </>
                  )}
                </>
              )}
            </>
          ) : state.recovery ? (
            <View style={s.card}>
              <Text style={s.heading}>
                {state.recovery.hosting
                  ? 'Восстановить комнату?'
                  : 'Вернуться в комнату?'}
              </Text>
              <Text style={s.text}>
                Сеанс «{state.recovery.title}» был прерван. Подключитесь к
                прежней сети Wi-Fi.
              </Text>
              <Button
                subtle
                label="История переписки"
                onPress={() => setArchive(true)}
              />
              <Button label="Восстановить" onPress={() => run('restore')} />
              <Button
                subtle
                label="Завершить сеанс"
                onPress={() => run('discard')}
              />
            </View>
          ) : screen === 'create' ? (
            <NewRoom
              title={title}
              setTitle={setTitle}
              back={() => {
                report('');
                show('rooms');
              }}
              create={() => {
                Keyboard.dismiss();
                run('host', { name, title });
              }}
            />
          ) : (
            <ScrollView
              key={screen}
              contentContainerStyle={lobby ? s.lobby : s.stack}
              keyboardShouldPersistTaps="handled"
            >
              {screen === 'loading' ? null : screen === 'name' ? (
                <>
                  <Text style={s.heading}>Мой профиль</Text>
                  <Text style={s.text}>
                    Профиль хранится на этом устройстве. Его увидят владелец при
                    подаче заявки и участники после входа.
                  </Text>
                  <Pressable
                    style={s.photo}
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={choosePhoto}
                  >
                    <Avatar name={name} photo={photo} size={88} />
                    <Text style={s.label}>
                      {photo
                        ? 'Изменить фото'
                        : 'Добавить фото (необязательно)'}
                    </Text>
                  </Pressable>
                  {photo ? (
                    <Button
                      subtle
                      label="Убрать фото"
                      onPress={() => setPhoto(undefined)}
                    />
                  ) : null}
                  <TextInput
                    {...field}
                    placeholder="Ваше имя"
                    value={name}
                    onChangeText={setName}
                    maxLength={40}
                  />
                  <TextInput
                    {...field}
                    placeholder="Логин"
                    autoCapitalize="none"
                    autoCorrect={false}
                    value={login}
                    onChangeText={setLogin}
                    maxLength={33}
                  />
                  <Text style={s.meta}>Логин: латинские буквы, цифры и _</Text>
                  {busy ? (
                    <Text style={s.text}>Подождите…</Text>
                  ) : (
                    <>
                      <Button
                        label={
                          saved ? 'Сохранить' : 'Сохранить и найти комнаты'
                        }
                        onPress={saveProfile}
                      />
                      {saved ? (
                        <Button
                          subtle
                          label="Отмена"
                          onPress={() => {
                            fillProfile(saved);
                            report('');
                            show('rooms');
                          }}
                        />
                      ) : null}
                    </>
                  )}
                </>
              ) : screen === 'manual' ? (
                <>
                  <Text style={s.heading}>Ввести адрес вручную</Text>
                  <Text style={s.text}>
                    Укажите адрес и порт с экрана приглашения владельца комнаты.
                  </Text>
                  <TextInput
                    {...field}
                    autoFocus
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder="192.168.1.10:48573"
                    value={address}
                    onChangeText={setAddress}
                  />
                  <Button
                    label="Отправить заявку"
                    onPress={() => {
                      const target = parseAddress(address.trim());
                      if (target) join(target);
                      else report('Проверьте адрес и порт');
                    }}
                  />
                  <Button
                    subtle
                    label="Назад"
                    onPress={() => {
                      report('');
                      show('rooms');
                    }}
                  />
                  {network}
                </>
              ) : (
                <>
                  <Lobby
                    settings={() => configure(true)}
                    history={compactLobby ? () => setArchive(true) : undefined}
                    profile={{ name, login, photo }}
                    state={state}
                    edit={() => show('name')}
                    create={() => show('create')}
                    manual={() => show('manual')}
                    run={run}
                    join={join}
                    address={address}
                  />
                  {!compactLobby ? (
                    <View style={s.archiveButton}>
                      <Button
                        subtle
                        label="История переписки"
                        onPress={() => setArchive(true)}
                      />
                    </View>
                  ) : null}
                  {!settings && <UpdatePanel compact={compactLobby} />}
                </>
              )}
            </ScrollView>
          )}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </View>
  );
}
export default function App() {
  return (
    <SafeAreaProvider>
      <Preferences>
        <Chat />
      </Preferences>
    </SafeAreaProvider>
  );
}
const useStyles = themed(c =>
  StyleSheet.create({
    wallpaper: {
      ...StyleSheet.absoluteFill,
      width: undefined,
      height: undefined,
    },
    viewport: { flex: 1, backgroundColor: c.page },
    fill: { flex: 1 },
    page: { flex: 1, padding: 18, gap: 12 },
    photo: { alignItems: 'center', gap: 10 },
    archiveButton: { marginTop: 12 },
    lobbyPage: { paddingVertical: 0, gap: 0 },
    lobby: {
      paddingTop: 6,
      paddingBottom: 16,
      maxWidth: 560,
      width: '100%',
      alignSelf: 'center',
    },
    stack: { gap: 14, paddingVertical: 16 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      justifyContent: 'space-between',
    },
    brand: { fontWeight: '900', letterSpacing: 3, color: c.accent },
    heading: { fontWeight: '700', fontSize: 26, color: c.text, flexShrink: 1 },
    text: { color: c.muted, fontSize: 15, lineHeight: 22 },
    label: { color: c.text, fontSize: 16 },
    meta: { color: c.accent, fontSize: 13 },
    warn: { color: c.warning },
    button: {
      paddingHorizontal: 16,
      paddingVertical: 14,
      backgroundColor: c.primary,
      alignItems: 'center',
      borderRadius: 14,
    },
    subtle: { backgroundColor: c.secondary },
    primaryLabel: { color: c.onPrimary, fontSize: 16, fontWeight: '700' },
    pressed: { opacity: 0.65 },
    input: {
      borderRadius: 14,
      padding: 14,
      backgroundColor: c.input,
      fontSize: 16,
      color: c.text,
    },
    card: { padding: 16, gap: 12, backgroundColor: c.card, borderRadius: 20 },
    requests: { maxHeight: 200 },
    qr: { width: '100%', aspectRatio: 1 },
  }),
);
