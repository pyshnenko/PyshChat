import React from 'react';
import {
  AppState,
  Modal,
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
import { labels, useCalls, type Media } from './calls';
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
  const session = !locked && room?.admitted ? room.session : undefined;
  const result = useCalls(
    media,
    async (peerId, signal) => {
      await call('callSignal', { session, peerId, signal });
    },
    notice,
    session,
    room?.members,
  );
  const { calls } = result;
  React.useEffect(() => {
    const listener = AppState.addEventListener('change', s => {
      if (s === 'background') calls.end();
    });
    return () => listener.remove();
  }, [calls]);
  const consumed = React.useRef<State['calls']>(undefined);
  React.useEffect(() => {
    if (!state.calls || consumed.current === state.calls) return;
    consumed.current = state.calls;
    if (session && AppState.currentState === 'active')
      for (const e of state.calls) {
        if (room?.members?.some(m => m.id === e.peer && m.online && !m.noDM))
          calls.receive(e.peer, e.signal);
      }
  }, [calls, state.calls, session, room?.members]);
  return result;
}
export function CallScreen({
  name,
  calls,
  view,
}: ReturnType<typeof useAndroidCalls> & { name?: string }) {
  const { styles: s } = useStyles();
  if (!view) return null;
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
    <Modal onRequestClose={() => calls.end()}>
      <View style={s.screen}>
        <Text style={s.title} numberOfLines={1}>
          {name}
        </Text>
        <Text style={s.status}>
          {video ? 'Видеозвонок' : 'Аудиозвонок'} · {labels[phase]}
        </Text>
        <View style={s.stage}>
          {video && remote && (
            <RTCView
              streamURL={remote.toURL()}
              style={StyleSheet.absoluteFill}
              objectFit="contain"
            />
          )}
          {video && local && !hidden && (
            <RTCView
              streamURL={local.toURL()}
              mirror
              zOrder={1}
              style={remote ? s.preview : StyleSheet.absoluteFill}
              objectFit="cover"
            />
          )}
          {!local && (
            <Text style={s.status}>
              При сворачивании приложения звонок завершится
            </Text>
          )}
        </View>
        <View style={s.controls}>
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
      </View>
    </Modal>
  );
}
const useStyles = themed(c =>
  StyleSheet.create({
    screen: { flex: 1, paddingVertical: 36, backgroundColor: c.page, gap: 12 },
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
