import { call } from './runtime';
import { formatSize } from '../address';
import { themed } from './theme';
import { Avatar } from './Avatar';
import React from 'react';
import {
  ToastAndroid,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { Session } from './types';

type Props = {
  dial?: (video: boolean) => void;
  search?: () => void;
  list: boolean;
  peer?: string;
  route?: string;
  back: () => void;
  unread: boolean;
  room: Session;
  leave: () => void;
  invite: () => void;
  info: () => void;
  alerts: () => void;
};
function Action({
  label,
  path,
  press,
}: {
  label: string;
  path: string;
  press: () => void;
}) {
  const { styles: s, colors } = useStyles();
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={press}
      style={s.action}
      android_ripple={{ color: colors.ripple, borderless: false }}
    >
      <Svg width={22} height={22} viewBox="0 0 24 24">
        <Path
          d={path}
          fill="none"
          stroke={colors.accent}
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </Pressable>
  );
}
export function RoomHeader({
  dial,
  search,
  list,
  peer,
  route,
  back,
  unread,
  room,
  leave,
  invite,
  info,
  alerts,
}: Props) {
  const { styles: s } = useStyles();
  const count = room.members?.length ?? 0;
  const status = list && room.status === 'Комната открыта' ? '' : room.status;
  const subtitle = peer
    ? route ?? 'Подключение…'
    : [status, count ? 'Участников: ' + count : ''].filter(Boolean).join(' · ');
  return (
    <View style={s.row}>
      {room.admitted && !list ? (
        <View>
          <Action
            label="К списку чатов"
            path="M20 12H4 M11 5l-7 7 7 7"
            press={back}
          />
          {unread ? <View pointerEvents="none" style={s.dot} /> : null}
        </View>
      ) : null}
      <Pressable
        disabled={!room.admitted}
        accessibilityRole="button"
        accessibilityLabel={
          peer ? 'История личного чата' : 'Информация о комнате'
        }
        style={s.summary}
        onPress={info}
      >
        <Text style={s.name} numberOfLines={1} ellipsizeMode="tail">
          {list ? 'Чаты' : peer ?? room.title}
        </Text>
        {subtitle ? (
          <Text style={s.meta} numberOfLines={peer ? 2 : 1}>
            {subtitle}
          </Text>
        ) : null}
      </Pressable>
      {dial && (
        <Action
          label="Позвонить"
          path="M4 3h4l2 5-3 2c1 3 4 6 7 7l2-3 5 2v4c0 1-1 2-3 2C10 21 3 14 2 6c0-2 1-3 2-3Z"
          press={() =>
            Alert.alert('Позвонить', peer, [
              { text: 'Аудиозвонок', onPress: () => dial(false) },
              { text: 'Видеозвонок', onPress: () => dial(true) },
              { text: 'Отмена', style: 'cancel' },
            ])
          }
        />
      )}
      {search && (
        <Action
          label="Поиск по чату"
          press={search}
          path="M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6"
        />
      )}
      {room.admitted ? (
        <Action
          label="Уведомления"
          press={alerts}
          path="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21a3 3 0 0 0 4 0"
        />
      ) : null}
      {room.hosting && !peer ? (
        <Action
          label="Пригласить"
          press={invite}
          path="M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M12.5 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M19 8v6 M16 11h6"
        />
      ) : null}
      {!room.admitted || list ? (
        <Action
          label="Выйти"
          press={() =>
            room.admitted
              ? Alert.alert(
                  'Выйти из комнаты?',
                  room.hosting
                    ? 'Связь прервётся у всех. Участников в сети: ' +
                        room.members.filter(m => m.online).length +
                        '.' +
                        (room.stats?.transfers
                          ? ' Активных передач: ' + room.stats.transfers + '.'
                          : '')
                    : room.hotspot?.startsWith('Wi-Fi:')
                    ? 'При выходе отключится точка доступа, созданная приложением. Другие участники потеряют связь с новым сервером.'
                    : 'Вы отключитесь от общего и личных чатов.',
                  [{ text: 'Отмена' }, { text: 'Выйти', onPress: leave }],
                )
              : leave()
          }
          path="M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5 M10 12h11 M16 7l5 5-5 5"
        />
      ) : null}
    </View>
  );
}
export function RoomInfo({
  room,
  remove,
  transfer,
}: {
  room: Session;
  remove: (id: string) => void;
  transfer: (id: string) => void;
}) {
  const { styles: s, colors } = useStyles();
  const st = room.stats;
  const guests = room.members.filter(m => m.id !== room.deviceId);
  const reason = room.webPort
    ? 'Сначала отключите вход с компьютера в приглашении.'
    : room.pending?.length
    ? 'Сначала разберите заявки на вход.'
    : guests.some(m => !m.online || !m.handover)
    ? 'Для передачи все участники должны быть в сети и использовать Android-версию 0.2.1 или новее.'
    : st?.transfers || st?.queued
    ? 'Дождитесь окончания передач и отправки очереди.'
    : '';
  const summary = st
    ? [
        room.hosting ? 'Владелец комнаты' : room.status,
        'Длительность: ' +
          Math.floor(st.seconds / 3600) +
          ' ч ' +
          (Math.floor(st.seconds / 60) % 60) +
          ' мин',
        ...(st.latency >= 0 && room.phase === 'connected'
          ? ['Последний ответ: ' + st.latency + ' мс']
          : []),
        'Повторных попыток: ' + st.retries,
        'Личных чатов через владельца: ' + st.relayed,
        'В очереди: ' + st.queued + ' · Передач: ' + st.transfers,
        'Вложения за запуск: ↑ ' +
          formatSize(st.sentBytes) +
          '  ↓ ' +
          formatSize(st.receivedBytes),
      ].join('\n')
    : '';
  return (
    <View style={s.panel}>
      <Text style={s.name}>{room.title}</Text>
      <Text style={s.meta}>Участники · {room.members.length}</Text>
      {room.members.map(m => (
        <View key={m.id} style={s.row}>
          <Avatar name={m.name} photo={m.photo} />
          <View style={s.summary}>
            <Text style={s.name} numberOfLines={1}>
              {m.name}
              {m.id === room.deviceId ? ' (вы)' : ''}
            </Text>
            {m.login ? <Text style={s.detail}>@{m.login}</Text> : null}
            <Text style={s.detail}>
              {m.browser ? 'Браузер · ' : ''}
              {m.id === room.ownerId ? 'Владелец · ' : ''}
              {m.id === room.deviceId ||
              (m.online && (room.hosting || room.status === 'В сети'))
                ? 'В сети'
                : 'Нет связи'}
            </Text>
          </View>
          {room.hosting &&
          !room.handover &&
          m.id !== room.deviceId &&
          m.online &&
          m.handover &&
          !reason ? (
            <Action
              label={'Передать управление: ' + m.name}
              path="M3 17 2 6l6 5 4-8 4 8 6-5-1 11H3Zm1 4h16"
              press={() =>
                Alert.alert(
                  'Передать управление?',
                  m.name +
                    ' будет вести комнату и принимать заявки. Вы останетесь участником. Если вы раздаёте Wi-Fi, не выключайте точку доступа.',
                  [
                    { text: 'Отмена', style: 'cancel' },
                    { text: 'Предложить', onPress: () => transfer(m.id) },
                  ],
                )
              }
            />
          ) : null}
          {room.hosting &&
          !room.handover &&
          m.id !== room.ownerId &&
          m.id !== room.deviceId ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={'Удалить участника ' + m.name}
              style={s.remove}
              onPress={() =>
                Alert.alert(
                  'Удалить участника?',
                  m.name +
                    ' потеряет доступ к чату и файлам этой комнаты. Для возвращения понадобится новая заявка.',
                  [
                    { text: 'Отмена', style: 'cancel' },
                    {
                      text: 'Удалить',
                      style: 'destructive',
                      onPress: () => remove(m.id),
                    },
                  ],
                )
              }
            >
              <Svg width={22} height={22} viewBox="0 0 24 24">
                <Path
                  d="M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M12.5 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M16 11h6"
                  fill="none"
                  stroke={colors.danger}
                  strokeWidth={1.8}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </Svg>
            </Pressable>
          ) : null}
        </View>
      ))}
      {room.hosting && guests.length && !room.handover ? (
        <Text style={s.detail}>
          {reason ||
            'Нажмите на корону рядом с участником, чтобы передать ему управление комнатой.'}
        </Text>
      ) : null}
      {st ? (
        <View style={s.panel}>
          <Text style={s.name}>Состояние соединения</Text>
          <Text style={s.detail} selectable>
            {summary}
          </Text>
          <Pressable
            accessibilityRole="button"
            style={s.row}
            onPress={() =>
              call('copyStats', { text: summary })
                .then(() =>
                  ToastAndroid.show(
                    'Диагностика скопирована',
                    ToastAndroid.SHORT,
                  ),
                )
                .catch(() =>
                  ToastAndroid.show(
                    'Не удалось скопировать',
                    ToastAndroid.SHORT,
                  ),
                )
            }
          >
            <Text style={{ color: colors.accent }}>
              Скопировать диагностику
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
const useStyles = themed(c =>
  StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    dot: {
      position: 'absolute',
      top: 1,
      right: 1,
      width: 10,
      height: 10,
      borderRadius: 5,
      backgroundColor: c.accent,
    },
    summary: { flex: 1, gap: 3, justifyContent: 'center', minHeight: 48 },
    action: {
      width: 42,
      height: 42,
      borderRadius: 23,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.action,
      overflow: 'hidden',
    },
    name: { color: c.text, fontSize: 17, fontWeight: '600' },
    meta: { color: c.accent, fontSize: 13 },
    detail: { color: c.muted, fontSize: 14 },
    remove: {
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: c.dangerSurface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    panel: { gap: 14 },
  }),
);
