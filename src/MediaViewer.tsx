import { themed } from './theme';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Image,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  StyleSheet,
  ToastAndroid,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import Video, { ViewType, type VideoRef } from 'react-native-video';
import { call } from './runtime';
import type { Message } from './types';
import { mediaType } from './chat';

const icons = {
  mic: [
    'Записать голосовое сообщение',
    'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3ZM5 10h2v2a5 5 0 0 0 10 0v-2h2v2a7 7 0 0 1-6 6.93V22h-2v-3.07A7 7 0 0 1 5 12Z',
  ],
  confirm: [
    'Сохранить изменения',
    'M9 16.2 4.8 12 3.4 13.4 9 19 21 7 19.6 5.6Z',
  ],
  attach: ['Прикрепить файл', 'M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7z'],
  play: ['Воспроизвести', 'M7 4v16l13-8z'],
  pause: ['Пауза', 'M6 4h4v16H6zM14 4h4v16h-4z'],
  send: ['Отправить', 'M2 3l20 9L2 21v-7l14-2-14-2Z'],
  saveDownload: ['Скачать в загрузки', 'M5 19h14v2H5zM9 3h6v8h4l-7 7-7-7h4z'],
  share: [
    'Поделиться',
    'M18 16a3 3 0 0 0-2.4 1.2L8.9 13a3 3 0 0 0 0-2l6.7-4.2A3 3 0 1 0 15 5l-7.2 4.4a3.2 3.2 0 1 0 0 5.2L15 19a3 3 0 1 0 3-3Z',
  ],
  expand: [
    'На весь экран',
    'M3 3h7v2H5v5H3zM21 3v7h-2V5h-5V3zM3 21v-7h2v5h5v2zM21 21h-7v-2h5v-5h2z',
  ],
  close: [
    'Закрыть',
    'M5.4 4 12 10.6 18.6 4 20 5.4 13.4 12 20 18.6 18.6 20 12 13.4 5.4 20 4 18.6 10.6 12 4 5.4Z',
  ],
};
export function IconButton({
  icon,
  onPress,
}: {
  icon: keyof typeof icons;
  onPress: () => void;
}) {
  const { styles: s, colors } = useStyles();
  const [label, path] = icons[icon];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        s.circle,
        (icon === 'send' || icon === 'confirm') && s.send,
        icon === 'attach' && s.attach,
        pressed && s.pressed,
      ]}
    >
      <Svg width={24} height={24} viewBox="0 0 24 24">
        <Path
          d={path}
          fill={
            icon === 'send' || icon === 'confirm'
              ? colors.onPrimary
              : colors.text
          }
        />
      </Svg>
    </Pressable>
  );
}
export const videoControls = { hideFullscreen: true };
function stamp(seconds: number) {
  return (
    Math.floor(seconds / 60) +
    ':' +
    String(Math.floor(seconds % 60)).padStart(2, '0')
  );
}
function Movie({
  item,
  position,
  visible,
}: {
  item: Message;
  position: number;
  visible: boolean;
}) {
  const { styles: s } = useStyles();
  const ref = useRef<VideoRef>(null);
  const width = useRef(0);
  const [paused, pause] = useState(false);
  const [time, setTime] = useState(position);
  const [duration, setDuration] = useState(0);
  const progressWidth = `${
    duration ? Math.min(100, (time / duration) * 100) : 0
  }%` as const;
  const source = React.useMemo(
    () => ({ uri: item.uri, startPosition: Math.floor(position * 1000) }),
    [item.uri, position],
  );
  return (
    <>
      <View pointerEvents="none" style={s.fill}>
        <Video
          ref={ref}
          source={source}
          paused={paused}
          viewType={ViewType.TEXTURE}
          resizeMode="contain"
          style={s.fill}
          onLoad={e => setDuration(e.duration)}
          onProgress={e => setTime(e.currentTime)}
          onEnd={() => {
            pause(true);
            ref.current?.seek(0);
            setTime(0);
          }}
          onError={() => Alert.alert('Видео не поддерживается')}
        />
      </View>
      {visible ? (
        <SafeAreaView edges={['bottom', 'left', 'right']} style={s.transport}>
          <IconButton
            icon={paused ? 'play' : 'pause'}
            onPress={() => pause(!paused)}
          />
          <Text style={s.time}>{stamp(time)}</Text>
          <Pressable
            accessibilityLabel="Перемотка"
            style={s.seek}
            onLayout={e => {
              width.current = e.nativeEvent.layout.width;
            }}
            onPress={e => {
              if (width.current && duration)
                ref.current?.seek(
                  Math.max(
                    0,
                    Math.min(1, e.nativeEvent.locationX / width.current),
                  ) * duration,
                );
            }}
          >
            <View pointerEvents="none" style={s.track}>
              <View style={[s.progress, { width: progressWidth }]} />
            </View>
          </Pressable>
          <Text style={s.time}>{stamp(duration)}</Text>
        </SafeAreaView>
      ) : null}
    </>
  );
}
export function MediaViewer({
  item,
  position,
  close,
}: {
  item: Message;
  position: number;
  close: () => void;
}) {
  const { styles: s } = useStyles();
  const [visible, setVisible] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saving = useRef(false);
  const reveal = useCallback(() => {
    clearTimeout(timer.current);
    setVisible(true);
    timer.current = setTimeout(() => setVisible(false), 3000);
  }, []);
  useEffect(() => {
    reveal();
    return () => clearTimeout(timer.current);
  }, [reveal]);
  async function perform(action: 'saveDownload' | 'share') {
    reveal();
    const save = action === 'saveDownload';
    if (save && saving.current) return;
    if (save) saving.current = true;
    try {
      if (save && Number(Platform.Version) < 29) {
        const grant = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE,
        );
        if (grant !== 'granted') {
          Alert.alert('Нет разрешения на сохранение');
          return;
        }
      }
      await call(action, {
        key: item.key,
        peerId: item.peerId,
        archive: item.archive,
      });
      if (save) ToastAndroid.show('Сохранено в «Загрузки»', ToastAndroid.SHORT);
    } catch {
      Alert.alert(
        save ? 'Не удалось сохранить файл' : 'Не удалось поделиться файлом',
      );
    } finally {
      if (save) saving.current = false;
    }
  }
  return (
    <Modal
      visible
      onRequestClose={close}
      onShow={reveal}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <SafeAreaProvider style={s.background}>
        <View style={s.fill} onTouchStart={reveal} onTouchEnd={reveal}>
          {mediaType(item) === 'video' ? (
            <Movie item={item} position={position} visible={visible} />
          ) : (
            <Image
              source={{ uri: item.uri }}
              resizeMode="contain"
              style={s.fill}
            />
          )}
          {visible ? (
            <SafeAreaView
              edges={['top', 'left', 'right']}
              pointerEvents="box-none"
              style={s.bar}
            >
              <IconButton icon="close" onPress={close} />
              <View pointerEvents="none" style={s.fill} />
              <IconButton
                icon="saveDownload"
                onPress={() => perform('saveDownload')}
              />
              <IconButton icon="share" onPress={() => perform('share')} />
            </SafeAreaView>
          ) : null}
        </View>
      </SafeAreaProvider>
    </Modal>
  );
}
const useStyles = themed(c =>
  StyleSheet.create({
    fill: { flex: 1 },
    background: { flex: 1, backgroundColor: c.viewer },
    circle: {
      width: 46,
      height: 46,
      borderRadius: 23,
      backgroundColor: c.overlay,
      alignItems: 'center',
      justifyContent: 'center',
    },
    attach: { backgroundColor: c.secondary },
    send: { backgroundColor: c.primary },
    pressed: { opacity: 0.65 },
    transport: {
      position: 'absolute',
      bottom: 0,
      left: 0,
      right: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      padding: 12,
      backgroundColor: c.overlay,
    },
    time: { fontSize: 12, color: c.text, fontVariant: ['tabular-nums'] },
    seek: { flex: 1, height: 44, justifyContent: 'center' },
    track: { height: 4, borderRadius: 2, backgroundColor: c.track },
    progress: { height: 4, borderRadius: 2, backgroundColor: c.accent },
    bar: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      padding: 12,
      flexDirection: 'row',
      gap: 8,
    },
  }),
);
