import { call } from './runtime';
import React, { useEffect, useRef, useState } from 'react';
import {
  AppState,
  Alert,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Avatar } from './Avatar';
import { ChatFeed } from './ChatFeed';
import { IconButton } from './MediaViewer';
import { themed } from './theme';
import type { Message, Session } from './types';

type Props = {
  group: Session;
  room: Session;
  draft: string;
  setDraft: (text: string) => void;
  run: (action: string, data?: object) => Promise<boolean>;
};

export function ChatThread({ group, room: live, draft, setDraft, run }: Props) {
  const [pages, setPages] = useState<number[]>([]);
  const before = pages.at(-1);
  const [page, setPage] = useState<{
    before: number;
    messages?: Message[];
    more?: boolean;
  }>();
  const { session, peerId } = live;
  useEffect(() => {
    if (!before) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      if (AppState.currentState === 'active') {
        try {
          const data = await call('timeline', { session, peerId, before });
          if (active) setPage({ ...data, before });
        } catch {
          if (active) setPages([]);
          return;
        }
      }
      if (active) timer = setTimeout(refresh, 1200);
    };
    refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [before, session, peerId]);
  const room = before && page?.before === before ? { ...live, ...page } : live;
  const pendingPage = !!before && before !== page?.before;
  const { styles: s, colors: c } = useStyles();
  const [key, select] = useState('');
  const [forwarding, forward] = useState(false);
  const [context, setContext] = useState<{ key: string; edit: boolean }>();
  const [revision, revise] = useState('');
  const input = useRef<TextInput>(null);
  const selected = room.messages?.find(m => m.key === key);
  const reference = room.messages?.find(m => m.key === context?.key);
  const editing = !!reference && context?.edit;
  const peers = group.members.filter(
    m =>
      m.id !== group.deviceId && m.id !== room.peerId && m.online && m.endpoint,
  );
  const close = () => {
    select('');
    forward(false);
  };
  function compose(m: Message, edit: boolean) {
    close();
    setContext({ key: m.key, edit });
    if (edit) revise(m.size ? m.caption ?? '' : m.text);
    requestAnimationFrame(() => input.current?.focus());
  }
  function remove(m: Message) {
    close();
    const all = m.mine || group.hosting || !!room.peerId;
    Alert.alert(
      'Удалить сообщение?',
      all
        ? 'Удаление для всех синхронизируется при подключении участников.'
        : 'Сообщение исчезнет только у вас.',
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Удалить у меня',
          onPress: () => run('change', { key: m.key, change: 'hide' }),
        },
        ...(all
          ? [
              {
                text: room.peerId ? 'Удалить у обоих' : 'Удалить у всех',
                style: 'destructive' as const,
                onPress: () => run('change', { key: m.key, change: 'delete' }),
              },
            ]
          : []),
      ],
    );
  }
  async function send() {
    const text = (editing ? revision : draft).trim();
    if (!text) return;
    const ok = editing
      ? await run('change', { key: reference.key, change: 'edit', text })
      : await run('send', { text, replyTo: reference?.key });
    if (ok) {
      setContext(undefined);
      setPages([]);
    }
  }
  async function relay(m: Message, destination: string) {
    close();
    if (await run('forward', { key: m.key, destination }))
      ToastAndroid.show('Добавлено в очередь отправки', ToastAndroid.SHORT);
  }
  function option(label: string, press: () => void, danger = false) {
    return (
      <Pressable accessibilityRole="button" style={s.action} onPress={press}>
        <Text style={[s.actionText, danger && s.danger]}>{label}</Text>
      </Pressable>
    );
  }
  return (
    <>
      {before ? (
        <View style={s.context}>
          <Pressable
            style={s.fill}
            onPress={() => setPages(p => p.slice(0, -1))}
          >
            <Text style={s.accent}>К более новым ↓</Text>
          </Pressable>
          <Pressable onPress={() => setPages([])}>
            <Text style={s.accent}>К последним</Text>
          </Pressable>
        </View>
      ) : null}
      {pendingPage ? (
        <Text style={s.muted}>Загружаем сообщения…</Text>
      ) : (
        <ChatFeed
          key={room === live ? 'latest' : String(before)}
          older={
            room.more &&
            (!before || before === page?.before) &&
            room.messages?.length
              ? () => setPages(p => [...p, room.messages![0].row])
              : undefined
          }
          historical={!!before}
          covered={!!selected}
          room={room}
          light={c.light}
          run={run}
          menu={m => {
            Keyboard.dismiss();
            forward(false);
            select(m.key);
          }}
        />
      )}
      {reference ? (
        <View style={s.context}>
          <View style={s.fill}>
            <Text style={s.accent} numberOfLines={1}>
              {editing ? 'Редактирование' : 'Ответ: ' + reference.name}
            </Text>
            <Text numberOfLines={1} style={s.muted}>
              {reference.caption ?? reference.text}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Отменить"
            style={s.cancel}
            onPress={() => setContext(undefined)}
          >
            <Text style={s.actionText}>×</Text>
          </Pressable>
        </View>
      ) : null}
      <View style={s.row}>
        {!editing ? (
          <IconButton
            icon="attach"
            onPress={async () => {
              if (await run('pick', { replyTo: reference?.key }))
                setContext(undefined);
            }}
          />
        ) : null}
        <TextInput
          ref={input}
          style={s.input}
          multiline
          maxLength={3000}
          cursorColor={c.accent}
          selectionColor={c.accent + '40'}
          placeholderTextColor={c.placeholder}
          placeholder={editing && reference.size ? 'Подпись' : 'Сообщение'}
          value={editing ? revision : draft}
          onChangeText={editing ? revise : setDraft}
        />
        <IconButton icon={editing ? 'confirm' : 'send'} onPress={send} />
      </View>
      {selected ? (
        <Modal transparent animationType="fade" onRequestClose={close}>
          <View style={s.overlay}>
            <Pressable
              accessibilityLabel="Закрыть меню"
              style={StyleSheet.absoluteFill}
              onPress={close}
            />
            <SafeAreaView edges={['bottom']} style={s.sheet}>
              <View style={s.summary}>
                <Text style={s.accent} numberOfLines={1}>
                  {forwarding
                    ? 'Переслать в…'
                    : selected.mine
                    ? 'Вы'
                    : selected.name}
                </Text>
                <Text selectable style={s.muted} numberOfLines={2}>
                  {selected.caption ?? selected.text}
                </Text>
              </View>
              <ScrollView>
                {forwarding ? (
                  <>
                    {room.peerId
                      ? option('Общий чат · ' + group.title, () =>
                          relay(selected, ''),
                        )
                      : null}
                    {peers.map(m => (
                      <Pressable
                        key={m.id}
                        accessibilityRole="button"
                        style={[s.row, s.action]}
                        onPress={() => relay(selected, m.id)}
                      >
                        <Avatar size={34} name={m.name} photo={m.photo} />
                        <Text numberOfLines={1} style={[s.fill, s.actionText]}>
                          {m.name}
                          {m.login ? ' @' + m.login : ''}
                        </Text>
                      </Pressable>
                    ))}
                    {!peers.length && !room.peerId ? (
                      <Text style={s.muted}>Нет других доступных чатов</Text>
                    ) : null}
                  </>
                ) : (
                  <>
                    {option('Ответить', () => compose(selected, false))}
                    {option('Переслать', () => {
                      if (selected.size && !selected.ready) {
                        close();
                        Alert.alert(
                          'Сначала скачайте вложение',
                          'После загрузки выберите «Переслать» ещё раз.',
                          [
                            { text: 'Отмена' },
                            {
                              text: 'Скачать',
                              onPress: () =>
                                run('download', { key: selected.key }),
                            },
                          ],
                        );
                        return;
                      }
                      forward(true);
                    })}
                    {selected.mine
                      ? option('Редактировать', () => compose(selected, true))
                      : null}
                    {option('Удалить', () => remove(selected), true)}
                  </>
                )}
                {option('Отмена', close)}
              </ScrollView>
            </SafeAreaView>
          </View>
        </Modal>
      ) : null}
    </>
  );
}
const useStyles = themed(c =>
  StyleSheet.create({
    row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
    fill: { flex: 1 },
    input: {
      flex: 1,
      maxHeight: 120,
      borderRadius: 14,
      padding: 14,
      backgroundColor: c.input,
      fontSize: 16,
      color: c.text,
    },
    overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#0007' },
    sheet: {
      backgroundColor: c.surface,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      padding: 20,
      maxHeight: '80%',
    },
    summary: {
      paddingBottom: 14,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: c.divider,
      gap: 5,
    },
    action: { minHeight: 50, justifyContent: 'center' },
    actionText: { fontSize: 17, color: c.text },
    context: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingLeft: 12,
      backgroundColor: c.surface,
      borderLeftWidth: 3,
      borderColor: c.accent,
      borderRadius: 10,
      paddingVertical: 6,
    },
    cancel: {
      width: 44,
      height: 44,
      justifyContent: 'center',
      alignItems: 'center',
    },
    muted: { color: c.muted, fontSize: 14 },
    accent: { color: c.accent, fontSize: 15, fontWeight: '600' },
    danger: { color: c.danger },
  }),
);
