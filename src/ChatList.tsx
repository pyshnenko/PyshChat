import { themed } from './theme';
import { Avatar } from './Avatar';
import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Session } from './types';
import { label } from './chat';

function preview(room?: Session) {
  if (room?.draft) return 'Черновик: ' + room.draft;
  const last = room?.messages?.at(-1);
  return last ? (last.mine ? 'Вы: ' : '') + label(last) : '';
}
export function ChatList({
  room,
  open,
}: {
  room: Session;
  open: (id: string) => void;
}) {
  const { styles: s } = useStyles();
  const peers = room.members.filter(
    m =>
      room.roomDM !== false &&
      !m.noDM &&
      m.id !== room.deviceId &&
      (m.online || room.dialogs?.[m.id]),
  );
  return (
    <ScrollView contentContainerStyle={s.stack}>
      <Text style={s.label}>ОБЩИЙ ЧАТ</Text>
      <Pressable
        style={s.row}
        onPress={() => open('')}
        accessibilityRole="button"
        accessibilityLabel="Общий чат"
      >
        <View style={s.group}>
          <Text style={s.hash}>#</Text>
        </View>
        <View style={s.info}>
          <Text numberOfLines={1} style={s.title}>
            {room.title}
          </Text>
          <Text numberOfLines={1} style={s.preview}>
            {room.muted ? 'Без звука · ' : ''}
            {preview(room) || 'Участников: ' + room.members.length}
          </Text>
        </View>
        {room.unread ? <Text style={s.dot}>{room.unread}</Text> : null}
      </Pressable>
      <Text style={s.label}>ЛИЧНЫЕ ЧАТЫ</Text>
      {!peers.length ? (
        <Text style={s.preview}>
          {room.roomDM === false
            ? 'Личные чаты отключены'
            : 'Нет доступных собеседников'}
        </Text>
      ) : null}
      {peers.map(m => {
        const dialog = room.dialogs?.[m.id];
        const incompatible = m.browser && !room.hosting && !m.spki;
        const state = incompatible
          ? 'Обновите приложение владельца'
          : !m.online
          ? 'Не в сети'
          : m.browser
          ? 'Браузер · В сети'
          : !m.endpoint
          ? 'Нужно обновить приложение'
          : m.id === room.ownerId
          ? 'Владелец · В сети'
          : 'В сети';
        return (
          <Pressable
            key={m.id}
            style={s.row}
            accessibilityRole="button"
            accessibilityLabel={'Личный чат: ' + m.name}
            disabled={
              incompatible ||
              (!dialog && (!m.online || (!m.endpoint && !m.browser)))
            }
            onPress={() => open(m.id)}
          >
            <Avatar name={m.name} photo={m.photo} />
            <View style={s.info}>
              <Text numberOfLines={1} style={s.title}>
                {m.name}
                {m.login ? <Text style={s.preview}> @{m.login}</Text> : null}
              </Text>
              <Text numberOfLines={1} style={s.preview}>
                {dialog?.muted ? 'Без звука · ' : ''}
                {preview(dialog) || state}
              </Text>
              {dialog?.route === 'relay' || dialog?.route === 'fileRelay' ? (
                <Text style={s.notice}>Через сервер</Text>
              ) : null}
            </View>
            {dialog?.unread ? <Text style={s.dot}>{dialog.unread}</Text> : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
const useStyles = themed(c =>
  StyleSheet.create({
    stack: { gap: 10, paddingBottom: 24 },
    label: {
      fontSize: 12,
      letterSpacing: 1.3,
      fontWeight: '700',
      color: c.accent,
      marginTop: 15,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      padding: 13,
      borderRadius: 18,
      backgroundColor: c.card,
    },
    group: {
      backgroundColor: c.primary,
      borderRadius: 16,
      width: 46,
      height: 46,
      alignItems: 'center',
      justifyContent: 'center',
    },
    hash: { color: c.onPrimary, fontWeight: '800', fontSize: 25 },
    info: { flex: 1, gap: 4 },
    title: { fontSize: 17, fontWeight: '600', color: c.text },
    preview: { color: c.muted, fontSize: 14, lineHeight: 20 },
    dot: {
      minWidth: 24,
      lineHeight: 24,
      paddingHorizontal: 6,
      textAlign: 'center',
      fontWeight: '700',
      color: c.onPrimary,
      borderRadius: 12,
      backgroundColor: c.primary,
    },
    notice: { color: c.notice, fontSize: 12 },
  }),
);
