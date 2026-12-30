import React, { useEffect, useState, useRef } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatSize } from '../address';
import { isVoice, mediaKind } from './chat';
import { clockLabel, dayLabel, storageTotals, webLinks } from './history';
import { MediaViewer } from './MediaViewer';
import { call } from './runtime';
import { themed } from './theme';
import type { Message, StorageInfo } from './types';

import { filters, type Filter } from './search';
type Target = { archive: string; title: string; showMedia?: boolean };
const warning =
  'Облачной копии нет. Возможно, скачать файлы повторно не получится. Копии в «Загрузках» останутся.';
const failure = () =>
  Alert.alert(
    'Не удалось выполнить действие',
    'Проверьте доступность файла или завершите активный сеанс.',
  );
function Choice({
  label,
  press,
  on = false,
  danger = false,
}: {
  label: string;
  press: () => void;
  on?: boolean;
  danger?: boolean;
}) {
  const { styles: s } = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={press}
      style={[s.chip, on && s.selected]}
    >
      <Text style={[s.accent, on && s.selectedText, danger && s.danger]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function Archive({
  jump,
  storageOnly = false,
  initial,
  close,
}: {
  jump?: (row: number) => void;
  storageOnly?: boolean;
  initial?: Target;
  close: () => void;
}) {
  const { styles: s, colors: c } = useStyles();
  const [chat, select] = useState(initial);
  const [storage, manage] = useState(storageOnly);
  const [info, setInfo] = useState<StorageInfo>();
  const [generation, refresh] = useState(0);
  const [busy, wait] = useState(false);
  const [error, fail] = useState(false);
  useEffect(() => {
    if (initial) return;
    let active = true;
    call('overview')
      .then(r => {
        if (active) setInfo(r.storage);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [initial]);
  function back() {
    if (initial) close();
    else if (chat) select(undefined);
    else if (storage && !storageOnly) manage(false);
    else close();
  }
  async function change(action: string, data: object) {
    wait(true);
    try {
      const next = await call(action, data);
      setInfo(next.storage);
      refresh(v => v + 1);
    } catch {
      failure();
    } finally {
      wait(false);
    }
  }
  function clean(
    archive?: string,
    key?: string,
    erase = false,
    category = '',
    categoryTitle = '',
  ) {
    const title = category
      ? 'Удалить ' + categoryTitle.toLowerCase() + ' из всех чатов?'
      : erase
      ? 'Удалить историю на этом устройстве?'
      : key
      ? 'Удалить локальный файл?'
      : archive
      ? 'Очистить вложения этого чата?'
      : 'Очистить вложения всех чатов?';
    Alert.alert(
      title,
      (erase
        ? 'Исчезнут сообщения и вложения только у вас. '
        : 'Переписка сохранится. ') + warning,
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Удалить',
          style: 'destructive',
          onPress: () => change('clean', { archive, key, erase, category }),
        },
      ],
    );
  }
  function retention(days: number) {
    if (!days) {
      change('retention', { days });
      return;
    }
    Alert.alert(
      'Включить автоочистку?',
      'Файлы старше ' +
        days +
        ' дн. будут удалены сейчас и при следующих запусках вне сеанса. ' +
        warning,
      [
        { text: 'Отмена', style: 'cancel' },
        { text: 'Включить', onPress: () => change('retention', { days }) },
      ],
    );
  }
  const totals = storageTotals(info?.chats ?? []);
  const canClean = !initial && !!info && !info.recoverable;
  return (
    <Modal visible onRequestClose={back} animationType="slide">
      <SafeAreaView style={s.page}>
        <View style={s.header}>
          <Pressable
            onPress={back}
            accessibilityLabel="Назад"
            accessibilityRole="button"
            hitSlop={8}
          >
            <Text style={s.arrow}>←</Text>
          </Pressable>
          <Text numberOfLines={1} style={s.heading}>
            {chat?.title ?? (storage ? 'Использование памяти' : 'История')}
          </Text>
          {!chat && !storage ? (
            <Choice label="Память" press={() => manage(true)} />
          ) : null}
        </View>
        {busy ? <ActivityIndicator color={c.primary} /> : null}
        {chat ? (
          <Timeline
            key={chat.archive + generation}
            archive={chat.archive}
            media={chat.showMedia}
            jump={jump}
            chats={info?.chats}
            remove={
              canClean && !busy && chat.archive
                ? key => clean(chat.archive, key)
                : undefined
            }
          />
        ) : error ? (
          <Text style={s.muted}>Не удалось загрузить историю</Text>
        ) : !info ? (
          <ActivityIndicator color={c.primary} />
        ) : (
          <ScrollView
            pointerEvents={busy ? 'none' : 'auto'}
            contentContainerStyle={s.stack}
          >
            {storage ? (
              <View style={s.card}>
                <Text style={s.muted}>Переписка и вложения на устройстве</Text>
                <Text style={s.total}>
                  {formatSize(totals.total + info.database)}
                </Text>
                <View style={s.bar}>
                  {[totals.media, totals.docs, info.database].map(
                    (value, i) => (
                      <View
                        key={i}
                        style={{
                          flex: value,
                          backgroundColor: [c.primary, c.muted, c.avatar][i],
                        }}
                      />
                    ),
                  )}
                </View>
                <Text style={s.text}>
                  Фото и видео · {formatSize(totals.media)}
                </Text>
                <Text style={s.text}>
                  Документы · {formatSize(totals.docs)}
                </Text>
                <Text style={s.text}>
                  База данных · {formatSize(info.database)}
                </Text>
                {canClean ? (
                  <>
                    <Text style={s.title}>Автоочистка вложений</Text>
                    <View style={s.wrap}>
                      {[0, 1, 7, 30, 90].map(n => (
                        <Choice
                          key={n}
                          label={n ? n + ' дн.' : 'Никогда'}
                          on={n === info.days}
                          press={() => retention(n)}
                        />
                      ))}
                    </View>
                    <Text style={s.muted}>
                      По возрасту локальных файлов. Сообщения и очередь отправки
                      сохранятся.
                    </Text>
                    {totals.total > 0 && (
                      <View style={s.wrap}>
                        {[
                          ['photo', 'Фото'],
                          ['video', 'Видео'],
                          ['docs', 'Документы и аудио'],
                        ].map(([key, label]) => (
                          <Choice
                            key={key}
                            danger
                            label={label}
                            press={() =>
                              clean(undefined, undefined, false, key, label)
                            }
                          />
                        ))}
                      </View>
                    )}
                    {totals.total > 0 ? (
                      <Choice
                        danger
                        label="Очистить все вложения"
                        press={() => clean()}
                      />
                    ) : null}
                  </>
                ) : (
                  <Text style={s.muted}>
                    Для очистки завершите восстановление сеанса.
                  </Text>
                )}
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={() => select({ archive: '', title: 'Все чаты' })}
                style={s.input}
              >
                <Text style={s.accent}>Поиск по всем чатам ›</Text>
              </Pressable>
            )}
            {!info.chats.length ? (
              <Text style={s.title}>Пока нет сохранённых сообщений</Text>
            ) : null}
            {info.chats.map(item => (
              <View key={item.archive} style={s.entry}>
                <Pressable
                  onPress={() => select(item)}
                  accessibilityRole="button"
                  style={s.entryBody}
                >
                  <View style={s.line}>
                    <Text style={[s.title, s.fill]} numberOfLines={1}>
                      {item.title}
                    </Text>
                    <Text style={s.muted}>
                      {storage
                        ? formatSize(item.media + item.docs)
                        : item.sentAt
                        ? dayLabel(item.sentAt)
                        : ''}
                    </Text>
                  </View>
                  <Text style={s.accent}>
                    {item.direct ? 'Личный чат' : 'Группа'} · Сообщений:{' '}
                    {item.count}
                  </Text>
                  <Text style={s.muted} numberOfLines={2}>
                    {storage
                      ? 'Медиа: ' +
                        formatSize(item.media) +
                        ' · Документы: ' +
                        formatSize(item.docs)
                      : item.preview}
                  </Text>
                </Pressable>
                {storage && canClean ? (
                  <View style={s.wrap}>
                    {item.media + item.docs > 0 ? (
                      <Choice
                        label="Очистить вложения"
                        press={() => clean(item.archive)}
                      />
                    ) : null}
                    {item.pending ? (
                      <Text style={s.muted}>Есть неотправленные сообщения</Text>
                    ) : (
                      <Choice
                        danger
                        label="Удалить историю"
                        press={() => clean(item.archive, undefined, true)}
                      />
                    )}
                  </View>
                ) : null}
              </View>
            ))}
          </ScrollView>
        )}
      </SafeAreaView>
    </Modal>
  );
}

function Preview({ item }: { item: Message }) {
  const { styles: s } = useStyles();
  const [uri, set] = useState<string>();
  const video = mediaKind(item.text) === 'video';
  useEffect(() => {
    if (!video || !item.ready) return;
    let active = true;
    call('poster', { archive: item.archive, key: item.key })
      .then(r => {
        if (active) set(r.image);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [item.archive, item.key, item.ready, video]);
  const source = video ? uri : item.uri;
  return (
    <View style={s.preview}>
      {source && (
        <Image
          style={StyleSheet.absoluteFill}
          source={{ uri: source }}
          resizeMode="cover"
        />
      )}
      {(!item.ready || video) && (
        <Text style={s.badge}>{!item.ready ? 'Нет копии' : '▶'}</Text>
      )}
    </View>
  );
}
function Timeline({
  jump,
  chats,
  media,
  archive,
  remove,
}: {
  jump?: (row: number) => void;
  chats?: StorageInfo['chats'];
  archive: string;
  media?: boolean;
  remove?: (key: string) => void;
}) {
  const { styles: s, colors: c } = useStyles();
  const [query, search] = useState('');
  const [kind, filter] = useState<Filter>(media ? 'media' : 'all');
  const grid = kind === 'media';
  const names = new Map(chats?.map(t => [t.archive, t.title]));
  const [viewer, show] = useState<Message>();
  const [rows, setRows] = useState<Message[]>([]);
  const [more, setMore] = useState(false);
  const [busy, wait] = useState(true);
  const [before, cursor] = useState<number>();
  const [error, fail] = useState(false);
  const [retry, reload] = useState(0);
  const list = useRef<FlatList<Message>>(null);
  useEffect(() => {
    let active = true;
    wait(true);
    fail(false);
    if (!before) {
      setRows([]);
      setMore(false);
      list.current?.scrollToOffset({ offset: 0, animated: false });
    }
    const timer = setTimeout(
      () => {
        call('archivePage', { archive, kind, query, before })
          .then(data => {
            if (!active) return;
            const page = data.messages ?? [];
            setRows(old => (before ? [...old, ...page] : page));
            setMore(!!data.more);
          })
          .catch(() => {
            if (active) fail(true);
          })
          .finally(() => {
            if (active) wait(false);
          });
      },
      query && !before ? 220 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [archive, before, kind, query, retry]);
  function open(m: Message) {
    if (mediaKind(m.text)) show(m);
    else call('open', { archive: m.archive, key: m.key }).catch(failure);
  }
  return (
    <>
      <View style={s.field}>
        <TextInput
          style={[s.input, s.fill]}
          placeholder="Текст, подпись или имя файла"
          accessibilityLabel="Поиск по сообщениям"
          returnKeyType="search"
          placeholderTextColor={c.placeholder}
          value={query}
          maxLength={200}
          onChangeText={v => {
            cursor(undefined);
            search(v);
          }}
        />
        {query.length > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Очистить поиск"
            onPress={() => {
              cursor(undefined);
              search('');
            }}
          >
            <Text style={s.clear}>×</Text>
          </Pressable>
        )}
      </View>
      <View>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.tabs}
        >
          {(Object.keys(filters) as Filter[]).map(k => (
            <Choice
              key={k}
              label={k === 'media' ? 'Медиа' : filters[k]}
              on={kind === k}
              press={() => {
                if (kind !== k) {
                  cursor(undefined);
                  filter(k);
                }
              }}
            />
          ))}
        </ScrollView>
      </View>
      <FlatList
        key={grid ? 'grid' : 'list'}
        numColumns={grid ? 3 : 1}
        ref={list}
        data={rows}
        style={s.fill}
        keyboardShouldPersistTaps="handled"
        keyExtractor={m => m.archive + ':' + m.key}
        ListEmptyComponent={
          !busy && !error ? (
            <Text style={s.muted}>Ничего не найдено</Text>
          ) : null
        }
        ListFooterComponent={
          busy ? (
            <ActivityIndicator color={c.primary} />
          ) : error ? (
            <Choice label="Повторить" press={() => reload(n => n + 1)} />
          ) : more ? (
            <Choice
              label="Загрузить ещё"
              press={() => cursor(rows.at(-1)?.row)}
            />
          ) : null
        }
        renderItem={({ item: m, index }) => {
          const date = dayLabel(m.sentAt);
          const origin = !archive
            ? names.get(m.archive ?? '') ?? 'Чат'
            : undefined;
          const go = jump && (
            <Pressable accessibilityRole="button" onPress={() => jump(m.row)}>
              <Text style={s.link}>{grid ? 'К чату →' : 'К сообщению →'}</Text>
            </Pressable>
          );
          if (grid)
            return (
              <View style={s.tile}>
                <Pressable
                  disabled={!m.ready}
                  accessibilityRole="button"
                  accessibilityLabel={m.text}
                  onPress={() => open(m)}
                >
                  <Preview item={m} />
                </Pressable>
                <Text numberOfLines={1} style={s.muted}>
                  {origin ?? (m.mine ? 'Вы' : m.name)}
                </Text>
                <Text numberOfLines={1} style={s.muted}>
                  {date}
                </Text>
                {go}
                {remove && m.seq > 0 && m.bytes > 0 && (
                  <Pressable onPress={() => remove(m.key)}>
                    <Text style={s.danger}>Удалить</Text>
                  </Pressable>
                )}
              </View>
            );
          const type = m.size ? mediaKind(m.text) : undefined;
          const urls = webLinks(m.text + ' ' + (m.caption ?? ''));
          return (
            <View>
              {!index || date !== dayLabel(rows[index - 1].sentAt) ? (
                <Text style={s.date}>{date}</Text>
              ) : null}
              <View style={[s.card, m.mine && s.mine]}>
                {origin && (
                  <Text style={s.title} numberOfLines={1}>
                    {origin}
                  </Text>
                )}
                <View style={s.line}>
                  <Text style={[s.accent, s.fill]} numberOfLines={1}>
                    {m.mine ? 'Вы' : m.name}
                  </Text>
                  <Text style={s.muted}>{clockLabel(m.sentAt)}</Text>
                </View>
                {m.forwardedFrom ? (
                  <Text style={s.muted}>Переслано от {m.forwardedFrom}</Text>
                ) : null}
                {m.replyTo ? (
                  <Text style={s.quote} numberOfLines={2}>
                    {m.quote
                      ? m.quote.name + ': ' + m.quote.text
                      : 'Сообщение недоступно'}
                  </Text>
                ) : null}
                {m.size ? (
                  <Pressable
                    disabled={!m.ready}
                    onPress={() => open(m)}
                    accessibilityRole="button"
                  >
                    {type === 'image' && m.ready ? (
                      <Image
                        style={s.photo}
                        source={{ uri: m.uri }}
                        resizeMode="cover"
                      />
                    ) : null}
                    <Text style={s.title}>
                      {type === 'image'
                        ? 'Фото'
                        : type === 'video'
                        ? '▶ Видео'
                        : isVoice(m.text)
                        ? 'Голосовое сообщение'
                        : m.text}
                    </Text>
                    <Text style={s.muted}>
                      {formatSize(m.size)} ·{' '}
                      {m.ready ? 'Открыть' : 'Нет локальной копии'}
                    </Text>
                  </Pressable>
                ) : urls.includes(m.text.trim()) ? null : (
                  <Text selectable style={s.text}>
                    {m.text}
                  </Text>
                )}
                {m.caption && !urls.includes(m.caption.trim()) ? (
                  <Text selectable style={s.text}>
                    {m.caption.trim()}
                  </Text>
                ) : null}
                {m.edited ? <Text style={s.muted}>изменено</Text> : null}
                {urls.map(url => (
                  <Text
                    key={url}
                    style={s.accent}
                    accessibilityRole="link"
                    numberOfLines={2}
                    onPress={() =>
                      Linking.openURL(url).catch(() =>
                        Alert.alert('Не удалось открыть ссылку'),
                      )
                    }
                  >
                    ↗ {url}
                  </Text>
                ))}
                {go}
                {remove && m.seq > 0 && m.bytes > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => remove(m.key)}
                  >
                    <Text style={s.danger}>
                      Удалить файл · {formatSize(m.bytes)}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          );
        }}
      />
      {viewer ? (
        <MediaViewer item={viewer} position={0} close={() => show(undefined)} />
      ) : null}
    </>
  );
}

const useStyles = themed(c =>
  StyleSheet.create({
    field: {
      flexDirection: 'row',
      alignItems: 'center',
      borderRadius: 14,
      backgroundColor: c.input,
    },
    clear: {
      color: c.accent,
      fontSize: 24,
      paddingHorizontal: 14,
      paddingVertical: 6,
    },
    tile: { width: '33.33%', padding: 3, gap: 3, marginBottom: 8 },
    link: {
      color: c.accent,
      fontSize: 13,
      fontWeight: '600',
      paddingVertical: 7,
    },
    preview: {
      aspectRatio: 1,
      backgroundColor: c.input,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 10,
      overflow: 'hidden',
    },
    badge: {
      backgroundColor: '#081224bb',
      color: 'white',
      fontSize: 12,
      padding: 5,
      borderRadius: 6,
    },
    page: { flex: 1, backgroundColor: c.page, paddingHorizontal: 16 },
    fill: { flex: 1 },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minHeight: 64,
    },
    heading: { flex: 1, color: c.text, fontSize: 20, fontWeight: '800' },
    arrow: { color: c.accent, fontSize: 28 },
    stack: { gap: 10, paddingBottom: 32 },
    tabs: { gap: 5, paddingVertical: 12 },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      backgroundColor: c.action,
      paddingHorizontal: 9,
      paddingVertical: 10,
      borderRadius: 18,
    },
    selected: { backgroundColor: c.primary },
    selectedText: { color: c.onPrimary },
    accent: { color: c.accent, fontWeight: '600' },
    text: { fontSize: 16, color: c.text },
    title: { fontSize: 16, fontWeight: '700', color: c.text },
    muted: { color: c.muted, fontSize: 13 },
    danger: { color: c.danger, fontWeight: '600' },
    card: {
      backgroundColor: c.card,
      padding: 14,
      borderRadius: 16,
      gap: 8,
      marginBottom: 8,
    },
    mine: { backgroundColor: c.avatar },
    line: { flexDirection: 'row', gap: 10, alignItems: 'center' },
    total: { color: c.text, fontSize: 28, fontWeight: '800' },
    bar: {
      flexDirection: 'row',
      height: 10,
      borderRadius: 5,
      overflow: 'hidden',
    },
    entry: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: c.track,
      paddingBottom: 12,
      gap: 8,
    },
    entryBody: { gap: 5, paddingVertical: 6 },
    input: {
      justifyContent: 'center',
      backgroundColor: c.input,
      color: c.text,
      borderRadius: 14,
      paddingHorizontal: 14,
      minHeight: 46,
    },
    date: { color: c.muted, textAlign: 'center', paddingVertical: 10 },
    photo: { width: '100%', height: 180, borderRadius: 12, marginBottom: 8 },
    quote: {
      color: c.muted,
      borderLeftWidth: 2,
      borderColor: c.accent,
      paddingLeft: 8,
    },
  }),
);
