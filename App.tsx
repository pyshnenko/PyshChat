import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Image,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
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
      <Text style={subtle ? s.light : s.dark}>{label}</Text>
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
  const [remember, set] = useState(false);
  return (
    <View style={s.card}>
      <Text style={s.light}>
        {guest.name} · {guest.code}
      </Text>
      <View style={s.row}>
        <Text style={s.text}>Запомнить устройство</Text>
        <Switch value={remember} onValueChange={set} />
      </View>
      <View style={s.row}>
        <Button label="Принять" onPress={() => decide(true, remember)} />
        <Button subtle label="Отклонить" onPress={() => decide(false, false)} />
      </View>
    </View>
  );
}
function Chat() {
  const [state, set] = useState<State>({});
  const [name, setName] = useState('');
  const [title, setTitle] = useState('Рабочая группа');
  const [address, setAddress] = useState('');
  const [text, setText] = useState('');
  const [screen, show] = useState<'name' | 'rooms' | 'create'>('name');
  const [details, toggle] = useState(false);
  const [image, qr] = useState<string>();
  const [error, report] = useState('');
  const log = useRef<ScrollView>(null);
  const room = state.session;
  async function run(action: string, data: object = {}) {
    try {
      report('');
      if (
        (action === 'host' || action === 'join') &&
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
          return;
        }
      }
      const result = await call(action, data);
      if (action === 'qr') qr(result.image);
      if (action === 'send') setText('');
      if (action === 'stop') {
        toggle(false);
        qr(undefined);
        show('rooms');
        await call('scan');
      }
      set(await call('state'));
    } catch (e) {
      report(String(e));
    }
  }
  useEffect(() => {
    let alive = true;
    async function poll() {
      if (AppState.currentState === 'active') {
        try {
          const next = await call('state');
          if (alive) {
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
  }, []);
  const join = (target: Target) => run('join', { ...target, name });
  const field = { style: s.input, placeholderTextColor: '#92A5BD' };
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
    <SafeAreaView style={s.page}>
      <View style={s.row}>
        <Text style={s.brand}>PYSH CHAT</Text>
        {room ? (
          <Button subtle label="Выйти" onPress={() => run('stop')} />
        ) : null}
      </View>
      {error ? <Text style={s.warn}>{error}</Text> : null}
      {room ? (
        <>
          <View style={s.row}>
            <Text style={s.heading}>{room.title}</Text>
            {room.hosting ? (
              <Button
                subtle
                label="Пригласить"
                onPress={() => toggle(!details)}
              />
            ) : null}
          </View>
          <Text style={s.meta}>
            {room.status} {room.hosting ? '· ' + room.port : ''}
          </Text>
          {room.error ? <Text style={s.warn}>{room.error}</Text> : null}
          {!room.admitted ? (
            <ScrollView contentContainerStyle={s.stack}>
              <Text style={s.light}>Код для сверки: {room.code}</Text>
              <Text style={s.text}>
                Сравните код с владельцем до одобрения. Для новой заявки выйдите
                и выберите комнату снова.
              </Text>
              {network}
            </ScrollView>
          ) : (
            <>
              {details ? (
                <ScrollView contentContainerStyle={s.stack}>
                  <Text style={s.text}>
                    {state.info} Выберите адрес общей сети для QR. Для
                    постоянной связи подтвердите «Запомнить устройство» при
                    приёме заявки.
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
                  {trusted}
                  {network}
                  <Button label="К переписке" onPress={() => toggle(false)} />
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
                  <ScrollView
                    ref={log}
                    contentContainerStyle={s.stack}
                    onContentSizeChange={() =>
                      log.current?.scrollToEnd({ animated: false })
                    }
                  >
                    {!room.messages?.length ? (
                      <Text style={s.text}>
                        Пока нет сообщений. Напишите первым.
                      </Text>
                    ) : null}
                    {room.messages?.map(m => (
                      <View key={m.key} style={[s.bubble, m.mine && s.mine]}>
                        <Text style={s.meta}>{m.mine ? 'Вы' : m.name}</Text>
                        <Text selectable style={s.light}>
                          {m.text}
                        </Text>
                        {m.size ? (
                          <>
                            <Text style={s.text}>
                              {formatSize(m.size)} ·{' '}
                              {m.ready && m.seq
                                ? 100
                                : Math.floor((100 * m.bytes) / m.size)}
                              %
                            </Text>
                            <Button
                              subtle
                              label={
                                m.ready
                                  ? 'Открыть'
                                  : m.busy
                                  ? 'Загрузка…'
                                  : 'Скачать'
                              }
                              onPress={() =>
                                run(m.ready ? 'open' : 'download', {
                                  key: m.key,
                                })
                              }
                            />
                          </>
                        ) : null}
                        {m.mine ? (
                          <Text style={s.meta}>
                            {m.seq ? 'В комнате' : 'В очереди'}
                          </Text>
                        ) : null}
                      </View>
                    ))}
                  </ScrollView>
                  <View style={s.row}>
                    <Button subtle label="＋" onPress={() => run('pick')} />
                    <TextInput
                      {...field}
                      style={[s.input, s.grow]}
                      multiline
                      maxLength={3000}
                      placeholder="Сообщение"
                      value={text}
                      onChangeText={setText}
                    />
                    <Button
                      label="↑"
                      onPress={() =>
                        text.trim() && run('send', { text: text.trim() })
                      }
                    />
                  </View>
                </>
              )}
            </>
          )}
        </>
      ) : (
        <ScrollView
          contentContainerStyle={s.stack}
          keyboardShouldPersistTaps="handled"
        >
          {screen === 'name' ? (
            <>
              <Text style={s.heading}>Как вас зовут?</Text>
              <Text style={s.text}>
                Это имя увидят участники локальной комнаты.
              </Text>
              <TextInput
                {...field}
                placeholder="Ваше имя"
                value={name}
                onChangeText={setName}
                maxLength={40}
              />
              <Button
                label="Найти комнаты"
                onPress={() => {
                  if (name.trim()) {
                    show('rooms');
                    run('scan');
                  } else report('Введите имя');
                }}
              />
            </>
          ) : screen === 'create' ? (
            <>
              <Text style={s.heading}>Новая комната</Text>
              <TextInput
                {...field}
                value={title}
                onChangeText={setTitle}
                maxLength={40}
              />
              <Text style={s.text}>
                Этот телефон будет сервером. При выходе связь у всех участников
                прервётся.
              </Text>
              <Button
                label="Создать"
                onPress={() => run('host', { name, title })}
              />
              <Button subtle label="Назад" onPress={() => show('rooms')} />
              {network}
            </>
          ) : (
            <>
              <Text style={s.heading}>Комнаты рядом</Text>
              <Text style={s.meta}>{state.info}</Text>
              {state.rooms?.map(t => (
                <Button
                  key={t.host + t.port}
                  label={t.title + ' · ' + t.host}
                  onPress={() => join(t)}
                />
              ))}
              <View style={s.row}>
                <Button
                  label="Создать комнату"
                  onPress={() => show('create')}
                />
                <Button subtle label="Обновить" onPress={() => run('scan')} />
              </View>
              <View style={s.card}>
                <Text style={s.light}>По приглашению</Text>
                <Button
                  subtle
                  label="Сканировать QR"
                  onPress={() => run('camera')}
                />
                {state.invite ? (
                  <Button
                    label={'Войти · ' + state.invite.host}
                    onPress={() => join(state.invite!)}
                  />
                ) : null}
                <TextInput
                  {...field}
                  placeholder="192.168.1.10:48573"
                  autoCapitalize="none"
                  value={address}
                  onChangeText={setAddress}
                />
                <Button
                  subtle
                  label="Отправить заявку"
                  onPress={() => {
                    const t = parseAddress(address);
                    if (t) join(t);
                    else report('Проверьте адрес и порт');
                  }}
                />
              </View>
              {network}
              {trusted}
              <Button
                subtle
                label={'Изменить имя · ' + name}
                onPress={() => show('name')}
              />
            </>
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
export default function App() {
  return (
    <SafeAreaProvider>
      <Chat />
    </SafeAreaProvider>
  );
}
const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#081224', padding: 18, gap: 12 },
  stack: { gap: 14, paddingVertical: 16 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    justifyContent: 'space-between',
  },
  brand: { fontWeight: '900', letterSpacing: 3, color: '#63F1C7' },
  heading: { fontWeight: '700', fontSize: 26, color: 'white', flexShrink: 1 },
  text: { color: '#BACBE0', fontSize: 15, lineHeight: 22 },
  light: { color: 'white', fontSize: 16 },
  meta: { color: '#63F1C7', fontSize: 13 },
  warn: { color: '#FFAE98' },
  button: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: '#63F1C7',
    alignItems: 'center',
    borderRadius: 14,
  },
  subtle: { backgroundColor: '#203452' },
  dark: { color: '#081224', fontSize: 16, fontWeight: '700' },
  pressed: { opacity: 0.65 },
  input: {
    borderRadius: 14,
    padding: 14,
    backgroundColor: '#132440',
    fontSize: 16,
    color: 'white',
  },
  card: { padding: 16, gap: 12, backgroundColor: '#10203A', borderRadius: 20 },
  bubble: {
    padding: 14,
    gap: 6,
    backgroundColor: '#162A49',
    borderRadius: 18,
    maxWidth: '88%',
    alignSelf: 'flex-start',
  },
  mine: { alignSelf: 'flex-end', backgroundColor: '#11433F' },
  grow: { flex: 1, maxHeight: 120 },
  requests: { maxHeight: 200 },
  qr: { width: '100%', aspectRatio: 1 },
});
