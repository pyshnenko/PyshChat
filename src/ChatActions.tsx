import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  AppState,
  Keyboard,
  PanResponder,
  PermissionsAndroid,
  Pressable,
  Text,
  View,
  StyleSheet,
} from 'react-native';
import { call } from './runtime';
import { IconButton } from './MediaViewer';
import { themed } from './theme';

export function ReplySwipe({
  children,
  reply,
  disabled,
}: {
  children: React.ReactNode;
  reply: () => void;
  disabled: boolean;
}) {
  const offset = useRef(new Animated.Value(0)).current;
  const latest = useRef({ reply, disabled });
  latest.current = { reply, disabled };
  const gestures = React.useMemo(() => {
    function reset() {
      Animated.spring(offset, {
        toValue: 0,
        useNativeDriver: true,
        overshootClamping: true,
      }).start();
    }
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) =>
        !latest.current.disabled &&
        Math.abs(g.dx) > 12 &&
        Math.abs(g.dx) > Math.abs(g.dy) * 2,
      onPanResponderMove: (_, g) =>
        offset.setValue(Math.max(-76, Math.min(76, g.dx))),
      onPanResponderRelease: (_, g) => {
        reset();
        if (Math.abs(g.dx) > 52 && !latest.current.disabled)
          latest.current.reply();
      },
      onPanResponderTerminate: reset,
    });
  }, [offset]);
  return (
    <View {...gestures.panHandlers}>
      <Animated.Text
        pointerEvents="none"
        style={[
          s.arrow,
          {
            opacity: offset.interpolate({
              inputRange: [-55, 0],
              extrapolate: 'clamp',
              outputRange: [1, 0],
            }),
          },
        ]}
      >
        ↩
      </Animated.Text>
      <Animated.Text
        pointerEvents="none"
        style={[
          s.arrow,
          s.left,
          {
            opacity: offset.interpolate({
              inputRange: [0, 55],
              outputRange: [0, 1],
              extrapolate: 'clamp',
            }),
          },
        ]}
      >
        ↩
      </Animated.Text>
      <Animated.View style={{ transform: [{ translateX: offset }] }}>
        {children}
      </Animated.View>
    </View>
  );
}
export function VoiceButton({
  peerId,
  replyTo,
  done,
}: {
  peerId?: string;
  replyTo?: string;
  done: () => void;
}) {
  const { styles: t } = useStyles();
  const [started, start] = useState(0);
  const [seconds, tick] = useState(0);
  const alive = useRef(true);
  const busy = useRef(false);
  const recording = useRef(false);
  function cancel() {
    if (recording.current) call('voiceCancel').catch(() => {});
    recording.current = false;
    start(0);
  }
  useEffect(() => {
    alive.current = true;
    const listener = AppState.addEventListener('change', state => {
      if (state !== 'active') cancel();
    });
    return () => {
      alive.current = false;
      listener.remove();
      if (recording.current) call('voiceCancel').catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (!started) return;
    const timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - started) / 1000);
      tick(elapsed);
      if (elapsed >= 300) {
        clearInterval(timer);
        tick(300);
        call('voiceStop').catch(() => {
          cancel();
          Alert.alert('Не удалось завершить запись');
        });
      }
    }, 500);
    return () => clearInterval(timer);
  }, [started]);
  async function begin() {
    if (busy.current) return;
    busy.current = true;
    try {
      const permission = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      );
      if (!alive.current) return;
      if (permission !== 'granted') {
        Alert.alert('Для голосовых сообщений нужен доступ к микрофону');
        return;
      }
      Keyboard.dismiss();
      await call('voiceStart', { peerId });
      if (!alive.current || AppState.currentState !== 'active') {
        await call('voiceCancel');
        return;
      }
      recording.current = true;
      tick(0);
      start(Date.now());
    } catch {
      Alert.alert('Не удалось включить микрофон');
    } finally {
      busy.current = false;
    }
  }
  async function send() {
    if (busy.current) return;
    if (Date.now() - started < 700) return;
    busy.current = true;
    try {
      await call('voiceSend', { peerId, replyTo });
      done();
    } catch {
      Alert.alert('Не удалось отправить запись');
      await call('voiceCancel').catch(() => {});
    } finally {
      busy.current = false;
      recording.current = false;
      start(0);
    }
  }
  return started ? (
    <View style={t.record}>
      <Pressable accessibilityRole="button" onPress={cancel}>
        <Text style={t.cancel}>Отмена</Text>
      </Pressable>
      <Text style={t.timer}>
        {seconds === 300
          ? 'Запись готова · 5:00'
          : '● ' +
            Math.floor(seconds / 60) +
            ':' +
            String(seconds % 60).padStart(2, '0') +
            ' / 5:00'}
      </Text>
      <IconButton icon="send" onPress={send} />
    </View>
  ) : (
    <IconButton icon="mic" onPress={begin} />
  );
}
const s = StyleSheet.create({
  left: { left: 10, right: undefined },
  arrow: {
    position: 'absolute',
    right: 10,
    top: '30%',
    color: '#009E86',
    fontSize: 24,
  },
});
const useStyles = themed(c =>
  StyleSheet.create({
    record: {
      ...StyleSheet.absoluteFill,
      backgroundColor: c.surface,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      borderRadius: 16,
      paddingLeft: 12,
    },
    timer: { color: c.text, fontWeight: '600' },
    cancel: { color: c.danger, paddingVertical: 12 },
  }),
);
