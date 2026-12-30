import { label as messageLabel } from './chat';
import { VoiceButton } from './ChatActions';
import { reactions } from './protocol';
import { call } from './runtime';
import React, { useEffect, useRef, useState } from 'react';
import {
  AppState,
  BackHandler,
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
  dial?: (video: boolean) => void;
  found?: { row: number };
  locate: (value: undefined) => void;
  covered: boolean;
  group: Session;
  room: Session;
  media: () => void;
  run: (action: string, data?: object) => Promise<boolean>;
};

export function ChatThread({
  dial,
  group,
  room: live,
  media,
  run,
  found,
  locate,
  covered,
}: Props) {
  const [pages, setPages] = useState<number[]>([]);
  const before = pages.at(-1);
  const [target, setTarget] = useState<number>();
  function jump(row: number) {
    setTarget(row);
    Keyboard.dismiss();
    pick([]);
    setPages(stack => (stack.at(-1) === row + 1 ? stack : [...stack, row + 1]));
  }
  const [page, setPage] = useState<{
    before: number;
    messages?: Message[];
    more?: boolean;
  }>();
  const { session, peerId } = live;
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () =>
      setKeyboard(true),
    );
    const hide = Keyboard.addListener('keyboardDidHide', () =>
      setKeyboard(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const [draft, setDraft] = useState('');
  const changed = useRef(false);
  const pendingDraft = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const latestDraft = useRef('');
  const sending = useRef(false);
  const lastPulse = useRef(0);
  const [picked, pick] = useState<string[]>([]);
  useEffect(() => {
    if (!found) return;
    setTarget(found.row);
    pick([]);
    setPages([found.row + 1]);
    locate(undefined);
  }, [found, locate]);
  useEffect(() => {
    let active = true;
    call('draft', { session, peerId })
      .then(data => {
        if (active && !changed.current) {
          latestDraft.current = data.draft ?? '';
          setDraft(latestDraft.current);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      if (pendingDraft.current) {
        clearTimeout(pendingDraft.current);
        call('draft', { session, peerId, text: latestDraft.current }).catch(
          () => {},
        );
      }
      call('typing', { peerId, active: false }).catch(() => {});
    };
  }, [session, peerId]);
  useEffect(() => {
    if (!picked.length) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      pick([]);
      return true;
    });
    return () => back.remove();
  }, [picked.length]);
  function write(text: string) {
    changed.current = true;
    setDraft(text);
    latestDraft.current = text;
    clearTimeout(pendingDraft.current);
    const save = () => {
      pendingDraft.current = undefined;
      call('draft', { session, peerId, text }).catch(() => {});
    };
    if (text) pendingDraft.current = setTimeout(save, 200);
    else save();
    if (!text || Date.now() - lastPulse.current > 2000) {
      lastPulse.current = text ? Date.now() : 0;
      call('typing', { peerId, active: !!text }).catch(() => {});
    }
  }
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
  const batch = room.messages?.filter(m => picked.includes(m.key)) ?? [];
  const selected = room.messages?.find(m => m.key === key);
  const browserPeer = group.members.some(m => m.id === peerId && m.browser);
  const writers =
    live.typing
      ?.map(id => group.members.find(m => m.id === id)?.name)
      .filter(Boolean) ?? [];
  const match = !peerId && draft.match(/(?:^|\s)@([a-zA-Z0-9_]*)$/);
  const mentions = match
    ? group.members.filter(
        m =>
          m.id !== group.deviceId &&
          m.login?.toLowerCase().startsWith(match[1].toLowerCase()),
      )
    : [];
  const toggle = (m: Message) => {
    Keyboard.dismiss();
    pick(keys =>
      keys.includes(m.key) ? keys.filter(x => x !== m.key) : [...keys, m.key],
    );
  };
  function react(m: Message, emoji: string) {
    close();
    run('change', {
      change: 'reaction',
      key: m.key,
      text: m.reactions?.[room.deviceId] === emoji ? 'none' : emoji,
    });
  }
  async function copy(messages: Message[]) {
    close();
    if (
      await run('copy', {
        text: messages.map(m => m.caption ?? m.text).join('\n'),
      })
    ) {
      pick([]);
      ToastAndroid.show('Скопировано', ToastAndroid.SHORT);
    }
  }
  const reference = room.messages?.find(m => m.key === context?.key);
  const editing = !!reference && context?.edit;
  const peers = group.members.filter(
    m =>
      m.id !== group.deviceId &&
      m.id !== room.peerId &&
      group.roomDM !== false &&
      !m.noDM &&
      (!m.browser || group.hosting || !!m.spki) &&
      m.online &&
      (m.endpoint || m.browser),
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
    const items = batch.length ? batch : [m];
    const all = items.every(
      item => item.mine || (!browserPeer && (group.hosting || !!room.peerId)),
    );
    async function erase(change: string) {
      for (const item of items)
        if (!(await run('change', { key: item.key, change }))) return;
      pick([]);
    }
    Alert.alert(
      items.length > 1
        ? 'Удалить сообщения: ' + items.length + '?'
        : 'Удалить сообщение?',
      all
        ? 'Удаление для всех синхронизируется при подключении участников.'
        : 'Сообщение исчезнет только у вас.',
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Удалить у меня',
          onPress: () => erase('hide'),
        },
        ...(all
          ? [
              {
                text: room.peerId ? 'Удалить у обоих' : 'Удалить у всех',
                style: 'destructive' as const,
                onPress: () => erase('delete'),
              },
            ]
          : []),
      ],
    );
  }
  async function send() {
    const text = (editing ? revision : draft).trim();
    if (!text || sending.current) return;
    sending.current = true;
    const ok = editing
      ? await run('change', { key: reference.key, change: 'edit', text })
      : await run('send', { text, replyTo: reference?.key });
    sending.current = false;
    if (ok) {
      if (!editing && latestDraft.current === draft) write('');
      setContext(undefined);
      setPages([]);
    }
  }
  async function relay(m: Message, destination: string) {
    close();
    for (const item of batch.length ? batch : [m]) {
      if (!(await run('forward', { key: item.key, destination }))) return;
    }
    pick([]);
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
      {batch.length ? (
        <View style={s.context}>
          <Pressable onPress={() => pick([])}>
            <Text style={s.accent}>× {batch.length}</Text>
          </Pressable>
          <Pressable onPress={() => copy(batch)}>
            <Text style={s.accent}>Копировать</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              if (batch.some(m => m.size && !m.ready))
                return Alert.alert('Сначала скачайте вложения');
              select(batch[0].key);
              forward(true);
            }}
          >
            <Text style={s.accent}>Переслать</Text>
          </Pressable>
          <Pressable onPress={() => remove(batch[0])}>
            <Text style={s.danger}>Удалить</Text>
          </Pressable>
        </View>
      ) : live.pinned && !keyboard ? (
        <View style={s.context}>
          <Pressable style={s.fill} onPress={() => jump(live.pinned!.row)}>
            <Text style={s.accent}>Закреплённое сообщение</Text>
            <Text style={s.muted} numberOfLines={1}>
              {live.pinned.text}
            </Text>
          </Pressable>
          {!browserPeer && (group.hosting || peerId) ? (
            <Pressable
              style={s.cancel}
              accessibilityLabel="Открепить"
              onPress={() =>
                run('change', {
                  change: 'pin',
                  key: live.pinned?.key,
                  text: 'off',
                })
              }
            >
              <Text style={s.actionText}>×</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {before ? (
        <View style={s.context}>
          <Pressable
            style={s.fill}
            onPress={() => setPages(p => p.slice(0, -1))}
          >
            <Text style={s.accent}>К более новым ↓</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => setPages([])}>
            <Text style={s.accent}>
              К последним ↓{live.unread ? ' · ' + live.unread : ''}
            </Text>
          </Pressable>
        </View>
      ) : null}
      {pendingPage ? (
        <Text style={s.muted}>Загружаем сообщения…</Text>
      ) : (
        <ChatFeed
          dial={dial}
          key={room === live ? 'latest' : String(before)}
          older={
            room.more &&
            (!before || before === page?.before) &&
            room.messages?.length
              ? () => setPages(p => [...p, room.messages![0].row])
              : undefined
          }
          historical={!!before}
          jump={jump}
          unread={live.unread ?? 0}
          target={
            target !== undefined && before === target + 1 ? target : undefined
          }
          picked={picked}
          toggle={toggle}
          reply={m => compose(m, false)}
          react={react}
          covered={covered || !!selected}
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
      {writers.length ? (
        <Text style={s.accent}>
          {peerId
            ? 'Печатает…'
            : writers.slice(0, 2).join(', ') +
              (writers.length === 1 ? ' печатает…' : ' печатают…')}
        </Text>
      ) : null}
      {!editing && mentions.length && match ? (
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="handled"
          style={s.suggestions}
        >
          {mentions.map(m => (
            <Pressable
              key={m.id}
              style={s.chip}
              onPress={() =>
                write(
                  draft.slice(0, draft.length - match[1].length) +
                    m.login +
                    ' ',
                )
              }
            >
              <Text style={s.accent}>
                {m.name} · @{m.login}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {reference ? (
        <View style={s.context}>
          <View style={s.fill}>
            <Text style={s.accent} numberOfLines={1}>
              {editing ? 'Редактирование' : 'Ответ: ' + reference.name}
            </Text>
            <Text numberOfLines={1} style={s.muted}>
              {messageLabel(reference)}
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
      {group.fileLimit !== undefined && group.fileLimit < 2 ** 31 && (
        <Text style={s.muted}>
          {group.fileLimit
            ? 'Вложения до ' + group.fileLimit / 1048576 + ' МиБ'
            : 'Вложения отключены владельцем'}
        </Text>
      )}
      <View style={s.row}>
        {!editing && group.fileLimit !== 0 ? (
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
          onChangeText={editing ? revise : write}
        />
        {!editing && group.fileLimit !== 0 && !draft.trim() ? (
          <VoiceButton
            peerId={peerId}
            replyTo={reference?.key}
            done={() => {
              setContext(undefined);
              setPages([]);
            }}
          />
        ) : (
          <IconButton icon={editing ? 'confirm' : 'send'} onPress={send} />
        )}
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
                  {messageLabel(selected)}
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
                    <View style={s.emojiRow}>
                      {reactions.map(emoji => (
                        <Pressable
                          key={emoji}
                          style={[
                            s.emoji,
                            selected.reactions?.[room.deviceId] === emoji &&
                              s.chip,
                          ]}
                          onPress={() => react(selected, emoji)}
                        >
                          <Text style={s.symbol}>{emoji}</Text>
                        </Pressable>
                      ))}
                    </View>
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
                    {option('Копировать', () => copy([selected]))}
                    {option('Выбрать', () => {
                      close();
                      toggle(selected);
                    })}
                    {!browserPeer && (group.hosting || peerId)
                      ? option(
                          live.pinned?.key === selected.key
                            ? 'Открепить'
                            : 'Закрепить',
                          () => {
                            close();
                            run('change', {
                              change: 'pin',
                              key: selected.key,
                              text:
                                live.pinned?.key === selected.key
                                  ? 'off'
                                  : 'on',
                            });
                          },
                        )
                      : null}
                    {option('Фото и видео чата', () => {
                      close();
                      media();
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
    suggestions: { maxHeight: 46 },
    chip: {
      padding: 8,
      backgroundColor: c.surface,
      borderRadius: 14,
      marginRight: 4,
    },
    emojiRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingTop: 8,
    },
    emoji: { flex: 1, alignItems: 'center', paddingVertical: 8 },
    symbol: { fontSize: 24 },
    context: {
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      paddingRight: 6,
      gap: 6,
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
