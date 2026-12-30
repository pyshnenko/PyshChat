import React from 'react';
import {
  AppState,
  BackHandler,
  DeviceEventEmitter,
  PermissionsAndroid,
  Platform,
  Alert,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  mediaDevices,
  RTCView,
  RTCPeerConnection,
  type MediaStream,
} from 'react-native-webrtc';
import { useDuration, labels, useCalls, type Media } from './calls';
import { themed } from './theme';
import { call } from './runtime';
import type { State } from './types';
const media: Media<MediaStream> = {
  async capture(video) {
    const stream = await mediaDevices.getUserMedia({
      audio: true,
      video: video ? { facingMode: 'user' } : false,
    });
    if (
      !stream.getAudioTracks().length ||
      (video && !stream.getVideoTracks().length)
    ) {
      stream.release();
      throw Error('Permission');
    }
    return stream;
  },
  connect(stream, remote, status) {
    const pc = new RTCPeerConnection({ iceServers: [] });
    try {
      for (const track of stream.getTracks()) pc.addTrack(track, stream);
      pc.addEventListener('track', event => {
        if (event.streams[0]) remote(event.streams[0]);
      });
      pc.addEventListener('connectionstatechange', () =>
        status(pc.connectionState),
      );
      return {
        close: () => pc.close(),
        remote: d => pc.setRemoteDescription(d),
        async describe(offer) {
          await pc.setLocalDescription(
            offer ? await pc.createOffer() : await pc.createAnswer(),
          );
        },
        local: () =>
          pc.iceGatheringState === 'complete'
            ? pc.localDescription?.sdp
            : undefined,
      };
    } catch (error) {
      pc.close();
      throw error;
    }
  },
};
export function useAndroidCalls(
  state: State,
  locked: boolean,
  notice: (text: string) => void,
) {
  const room = state.session;
  const session = room?.admitted ? room.session : undefined;
  const result = useCalls(
    media,
    async (peerId, signal) => {
      await call('callSignal', { session, peerId, signal });
    },
    notice,
    session,
    room?.members,
  );
  const { calls, view } = result;
  const [pip, setPip] = React.useState(false);
  React.useEffect(() => {
    const listener = DeviceEventEmitter.addListener(
      'PyshPhone',
      (raw: string) => {
        const event = JSON.parse(raw);
        if (typeof event.pip === 'boolean') {
          setPip(event.pip);
          return;
        }
        if (event.session === session && event.peer === calls.current?.peer)
          calls.receive(event.peer, event.signal);
      },
    );
    return () => listener.remove();
  }, [calls, session]);
  React.useEffect(() => {
    if (locked || !session || AppState.currentState !== 'active') return;
    for (const e of state.calls ?? []) {
      if (!room?.members?.some(m => m.id === e.peer && m.online && !m.noDM))
        continue;
      calls.receive(e.peer, e.signal);
      if (
        e.answer &&
        calls.current?.peer === e.peer &&
        calls.current.id === e.signal.id
      )
        calls.accept();
    }
  }, [calls, locked, state.calls, session, room?.members]);
  React.useEffect(() => {
    if (!view || view.phase === 'incoming' || view.phase === 'outgoing') return;
    const { id, peer, video, phase } = view;
    call('phoneState', {
      session,
      id,
      peerId: peer,
      phase,
      video,
      media: !!view.local,
    }).catch(() => {
      if (calls.current?.id === id)
        calls.end('Не удалось запустить фоновый звонок');
    });
  }, [calls, session, view]);
  return { ...result, pip };
}
export function CallScreen({
  name,
  pip,
  calls,
  view,
}: ReturnType<typeof useAndroidCalls> & { name?: string }) {
  const { styles: s } = useStyles();
  const elapsed = useDuration(view?.started);
  const [rear, setRear] = React.useState(false);
  React.useEffect(() => {
    setRear(false);
    if (!view?.id) return;
    Keyboard.dismiss();
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      calls.end();
      return true;
    });
    return () => sub.remove();
  }, [calls, view?.id]);
  async function route(value: string) {
    try {
      if (
        value === 'bluetooth' &&
        Number(Platform.Version) >= 31 &&
        (await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
        )) !== PermissionsAndroid.RESULTS.GRANTED
      )
        return;
      await call('audioRoute', { route: value });
    } catch {
      Alert.alert(
        'Аудиоустройство недоступно',
        'Проверьте подключение гарнитуры.',
      );
    }
  }
  if (!view) return pip ? <View style={s.screen} /> : null;
  const { phase, video, local, remote, muted, hidden } = view;
  function button(label: string, action: () => void, danger = false) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={action}
        style={[s.button, danger && s.danger]}
      >
        <Text style={[s.label, danger && s.red]}>{label}</Text>
      </Pressable>
    );
  }
  return (
    <View style={[s.screen, pip && s.pip]}>
      {!pip && (
        <>
          <Text style={s.title} numberOfLines={1}>
            {name}
          </Text>
          <Text style={s.status}>
            {video ? 'Видеозвонок' : 'Аудиозвонок'} · {labels[phase]}
            {elapsed}
          </Text>
        </>
      )}
      <View style={s.stage}>
        {video && remote && (
          <RTCView
            streamURL={remote.toURL()}
            style={StyleSheet.absoluteFill}
            objectFit="contain"
          />
        )}
        {!pip && video && local && !hidden && (
          <RTCView
            streamURL={local.toURL()}
            mirror={!rear}
            zOrder={1}
            style={remote ? s.preview : StyleSheet.absoluteFill}
            objectFit="cover"
          />
        )}
        {!local && (
          <Text style={s.status}>
            {phase === 'incoming'
              ? 'Примите вызов, чтобы начать разговор'
              : 'Ожидаем подключения…'}
          </Text>
        )}
      </View>
      {!pip && (
        <View style={s.controls}>
          {local &&
            button('Звук', () =>
              Alert.alert(
                'Вывод звука',
                undefined,
                [
                  { text: 'Телефон', onPress: () => route('earpiece') },
                  { text: 'Динамик', onPress: () => route('speaker') },
                  { text: 'Bluetooth', onPress: () => route('bluetooth') },
                ],
                { cancelable: true },
              ),
            )}
          {local &&
            video &&
            !hidden &&
            button('Сменить камеру', () => {
              local.getVideoTracks()[0]?._switchCamera();
              setRear(!rear);
            })}
          {phase === 'incoming' && button('Принять', () => calls.accept())}
          {local &&
            button(muted ? 'Вкл. микрофон' : 'Выкл. микрофон', () =>
              calls.toggle('audio'),
            )}
          {local &&
            video &&
            button(hidden ? 'Вкл. камеру' : 'Выкл. камеру', () =>
              calls.toggle('video'),
            )}
          {button(
            phase === 'incoming' ? 'Отклонить' : 'Завершить',
            () => calls.end(),
            true,
          )}
        </View>
      )}
    </View>
  );
}
const useStyles = themed(c =>
  StyleSheet.create({
    pip: { paddingVertical: 0 },
    screen: {
      ...StyleSheet.absoluteFill,
      zIndex: 1000,
      paddingVertical: 36,
      backgroundColor: c.page,
      gap: 12,
    },
    title: {
      fontSize: 24,
      fontWeight: '700',
      textAlign: 'center',
      color: c.text,
    },
    status: { color: c.text, textAlign: 'center', paddingHorizontal: 16 },
    stage: { flex: 1, justifyContent: 'center' },
    preview: {
      position: 'absolute',
      right: 12,
      bottom: 12,
      width: 86,
      height: 116,
    },
    controls: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: 8,
    },
    button: { backgroundColor: c.primary, padding: 14, borderRadius: 24 },
    label: { color: c.onPrimary, fontWeight: '600' },
    danger: { backgroundColor: c.dangerSurface },
    red: { color: c.danger },
  }),
);
