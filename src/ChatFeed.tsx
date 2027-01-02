import { duration } from './calls';
import { useOptions } from './Settings';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewToken,
  useWindowDimensions,
} from 'react-native';
import Video, { ViewType } from 'react-native-video';
import { formatSize } from '../address';
import { ReplySwipe } from './ChatActions';
import { Avatar } from './Avatar';
import { IconButton, MediaViewer, videoControls } from './MediaViewer';
import { isVoice, delivery, mediaType, mediaKind } from './chat';
import { clockLabel, dayLabel } from './history';
import { readingChat } from './notifications';
import { call, markRead } from './runtime';
import type { Message, Session } from './types';

function Poster({ fileKey, peerId }: { fileKey: string; peerId?: string }) {
  const [uri, set] = useState<string>();
  useEffect(() => {
    let active = true;
    call('poster', { key: fileKey, peerId })
      .then(value => {
        if (active) set(value.image);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [fileKey, peerId]);
  return (
    <>
      {uri ? <Image style={StyleSheet.absoluteFill} source={{ uri }} /> : null}
      <Text style={mediaStyles.play}>▶</Text>
    </>
  );
}
const visibility = { itemVisiblePercentThreshold: 35, minimumViewTime: 350 };
const anchor = { minIndexForVisible: 0, autoscrollToTopThreshold: 40 };
type Props = {
  dial?: (video: boolean) => void;
  reply: (m: Message) => void;
  picked: string[];
  toggle: (m: Message) => void;
  react: (m: Message, emoji: string) => void;
  historical: boolean;
  jump: (row: number) => void;
  unread: number;
  target?: number;
  older?: () => void;
  covered: boolean;
  menu: (m: Message) => void;
  light: boolean;
  room: Session;
  run: (action: string, data: object) => void;
};
export function ChatFeed({
  dial,
  reply,
  picked,
  toggle,
  react,
  historical,
  jump,
  unread,
  target,
  older,
  covered,
  light,
  room,
  run,
  menu,
}: Props) {
  const { options, locked } = useOptions();
  const theme = light ? day : night;
  const [playing, play] = useState('');
  const [viewer, show] = useState<Message>();
  const list = useRef<FlatList<Message>>(null);
  const [scroll, setScroll] = useState<'bottom' | 'near' | 'away'>('bottom');
  const [viewport, setViewport] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const [highlight, setHighlight] = useState(target);
  useEffect(() => {
    if (target === undefined) return;
    const timer = setTimeout(() => setHighlight(undefined), 1800);
    return () => clearTimeout(timer);
  }, [target]);
  const position = useRef(0);
  const screenWidth = useWindowDimensions().width;
  const width = Math.min(screenWidth * 0.68, 360);
  const visible = useRef(0);
  const focused = useRef(true);
  const { session } = room;
  const hosting = room.hosting && !!room.peerId;
  const boundary = useRef(room.firstUnread);
  const update = useCallback(() => {
    const active =
      !locked &&
      !covered &&
      !viewer &&
      focused.current &&
      AppState.currentState === 'active';
    readingChat(session, active && !historical);
    if (active && visible.current) markRead(session, visible.current);
  }, [session, viewer, covered, historical, locked]);
  useEffect(() => {
    update();
    const focus = AppState.addEventListener('focus', () => {
      focused.current = true;
      update();
    });
    const blur = AppState.addEventListener('blur', () => {
      focused.current = false;
      readingChat(session, false);
    });
    const change = AppState.addEventListener('change', state => {
      if (state === 'active') update();
      else {
        readingChat(session, false);
        play('');
      }
    });
    return () => {
      readingChat(session, false);
      focus.remove();
      blur.remove();
      change.remove();
    };
  }, [update, session]);
  const onVisible = useCallback(
    ({ viewableItems }: { viewableItems: ViewToken<Message>[] }) => {
      visible.current = Math.max(
        0,
        ...viewableItems.map(({ item }) => (hosting ? item.row : item.seq)),
      );
      update();
    },
    [hosting, update],
  );
  const data = room.messages ?? [];
  const records = room.callHistory ?? [];
  function history(after: number, before: number) {
    return records
      .filter(item => item.after >= after && item.after < before)
      .reverse()
      .map(item => {
        const kind = item.video ? 'видеозвонок' : 'звонок';
        const direction = item.missed
          ? 'Пропущенный'
          : item.incoming
          ? '↙ Входящий'
          : '↗ Исходящий';
        return (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            disabled={!dial}
            onPress={() => dial?.(item.video)}
          >
            <Text style={[s.divider, theme.bubble, theme.author]}>
              {direction} {kind}
              {item.seconds >= 0 ? ' · ' + duration(item.seconds) : ''} ·{' '}
              {dayLabel(item.sentAt)} {clockLabel(item.sentAt)}
            </Text>
          </Pressable>
        );
      });
  }

  useEffect(() => {
    if (viewer && !room.messages?.some(m => m.key === viewer.key))
      show(undefined);
  }, [room.messages, viewer]);
  return (
    <View style={s.list}>
      {!data.length && !records.length ? (
        <Text style={theme.muted}>Пока нет сообщений. Напишите первым.</Text>
      ) : null}
      <FlatList
        ref={list}
        // At offset zero the inverted list already follows new messages.
        // Anchoring here can make RN wait for a scroll event that never
        // occurs on a short list, blocking subsequent visibility callbacks.
        maintainVisibleContentPosition={
          scroll === 'bottom' ? undefined : anchor
        }
        onLayout={event => setViewport(event.nativeEvent.layout.height)}
        onContentSizeChange={(_, height) => setContentHeight(height)}
        onScroll={event => {
          const { y } = event.nativeEvent.contentOffset;
          setScroll(
            y > anchor.autoscrollToTopThreshold
              ? 'away'
              : y > 0
              ? 'near'
              : 'bottom',
          );
        }}
        scrollEventThrottle={64}
        ListHeaderComponent={
          !historical ? (
            <View>{history(data.at(-1)?.row ?? 0, Infinity)}</View>
          ) : null
        }
        ListFooterComponent={
          older ? (
            <Pressable onPress={older} accessibilityRole="button">
              <Text style={[s.divider, theme.bubble, theme.author]}>
                Загрузить более ранние сообщения
              </Text>
            </Pressable>
          ) : null
        }
        inverted
        data={[...data].reverse()}
        style={s.list}
        keyboardShouldPersistTaps="handled"
        viewabilityConfig={visibility}
        onViewableItemsChanged={onVisible}
        renderItem={({ item: m, index }) => {
          const previous = data[data.length - 2 - index];
          const date =
            m.sentAt &&
            (!previous || dayLabel(m.sentAt) !== dayLabel(previous.sentAt)) ? (
              <Text style={[s.divider, theme.bubble, theme.author]}>
                {dayLabel(m.sentAt)}
              </Text>
            ) : null;
          const kind = mediaType(m);
          const voice = !!m.size && isVoice(m.text);
          const choosing = picked.length > 0;
          const chosen = picked.includes(m.key);
          const votes = Object.values(m.reactions ?? {});
          const media = m.size ? mediaKind(m.text) : undefined;
          const expand = () => {
            if (playing !== m.key) position.current = 0;
            play('');
            show({ ...m, peerId: room.peerId });
          };
          const seq = hosting ? m.row : m.seq;
          const status = delivery(seq, room.deviceId, room.members);
          const showAvatar = !room.peerId && !m.mine;
          // Reserve space for page margins, bubble padding and the avatar.
          const mediaWidth = showAvatar
            ? Math.max(1, Math.min(width, screenWidth - 100))
            : width;
          const mediaSize = { width: mediaWidth, height: mediaWidth * 0.66 };
          const bubble = (
            <Pressable
              accessible={!m.size}
              accessibilityRole="button"
              accessibilityHint="Открыть меню сообщения"
              onPress={() => (choosing ? toggle(m) : menu(m))}
              onLongPress={() => toggle(m)}
              style={[
                s.bubble,
                theme.bubble,
                m.mine && s.mine,
                m.mine && theme.mine,
                (chosen || highlight === m.row) && s.chosen,
              ]}
            >
              {!room.peerId ? (
                <Text style={theme.author}>{m.mine ? 'Вы' : m.name}</Text>
              ) : null}
              {m.forwardedFrom ? (
                <Text style={theme.author}>Переслано от {m.forwardedFrom}</Text>
              ) : null}
              {m.replyTo ? (
                <Pressable
                  disabled={!m.quote?.row}
                  accessibilityRole="button"
                  accessibilityLabel="К исходному сообщению"
                  onPress={() => m.quote?.row && jump(m.quote.row)}
                  style={[s.quote, { borderColor: theme.author.color }]}
                >
                  <Text style={theme.author} numberOfLines={1}>
                    {m.quote?.name ?? 'Сообщение удалено'}
                  </Text>
                  {m.quote ? (
                    <Text style={theme.muted} numberOfLines={2}>
                      {m.quote.text}
                    </Text>
                  ) : null}
                </Pressable>
              ) : null}
              {kind === 'image' ? (
                <Pressable
                  accessibilityLabel="Увеличить изображение"
                  onLongPress={() => toggle(m)}
                  onPress={() => {
                    play('');
                    show({ ...m, peerId: room.peerId });
                  }}
                >
                  <Image
                    resizeMode="contain"
                    source={{ uri: m.uri }}
                    style={[mediaStyles.media, mediaSize]}
                  />
                </Pressable>
              ) : null}
              {kind === 'video' ? (
                <View style={mediaSize}>
                  {playing === m.key ? (
                    <Video
                      source={{ uri: m.uri }}
                      style={[mediaStyles.media, mediaSize]}
                      viewType={ViewType.TEXTURE}
                      controls
                      controlsStyles={videoControls}
                      onProgress={e => {
                        position.current = e.currentTime;
                      }}
                      resizeMode="contain"
                      onEnd={() => play('')}
                      onError={() => {
                        play('');
                        run('open', { key: m.key });
                      }}
                    />
                  ) : (
                    <Pressable
                      accessibilityLabel="Воспроизвести видео"
                      onLongPress={() => toggle(m)}
                      style={[mediaStyles.media, mediaSize]}
                      onPress={() => {
                        position.current = 0;
                        play(m.key);
                      }}
                    >
                      <Poster fileKey={m.key} peerId={room.peerId} />
                    </Pressable>
                  )}
                  <View style={s.expand}>
                    <IconButton icon="expand" onPress={expand} />
                  </View>
                </View>
              ) : null}
              {voice && m.ready ? (
                <Pressable
                  accessibilityRole="button"
                  style={s.voice}
                  onLongPress={() => toggle(m)}
                  onPress={() => play(playing === m.key ? '' : m.key)}
                >
                  <Text style={theme.author}>
                    {playing === m.key
                      ? '■ Остановить'
                      : '▶ Голосовое сообщение'}
                  </Text>
                  {playing === m.key ? (
                    <Video
                      source={{ uri: m.uri }}
                      onEnd={() => play('')}
                      onError={() => {
                        play('');
                        run('open', { key: m.key });
                      }}
                      style={s.audio}
                    />
                  ) : null}
                </Pressable>
              ) : null}
              {!kind && !(voice && m.ready) ? (
                <Text style={[theme.body, { fontSize: options.font }]}>
                  {voice
                    ? 'Голосовое сообщение'
                    : media
                    ? media === 'video'
                      ? 'Видео'
                      : 'Изображение'
                    : m.size
                    ? m.text
                    : m.text.split(/(@[a-zA-Z0-9_]{1,32}\b)/g).map((part, i) =>
                        i % 2 ? (
                          <Text key={i} style={theme.author}>
                            {part}
                          </Text>
                        ) : (
                          part
                        ),
                      )}
                </Text>
              ) : null}
              {m.size && (!(kind || (voice && m.ready)) || !m.seq) ? (
                <>
                  <Text style={theme.muted}>
                    {formatSize(m.size)} ·{' '}
                    {m.ready && m.seq
                      ? 100
                      : Math.floor((100 * m.bytes) / m.size)}
                    %
                  </Text>
                  {!kind && !(voice && m.ready) ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={!m.ready && m.busy}
                      style={mediaStyles.link}
                      onPress={() =>
                        run(m.ready ? 'open' : 'download', { key: m.key })
                      }
                    >
                      <Text style={theme.author}>
                        {m.ready ? 'Открыть' : m.busy ? 'Загрузка…' : 'Скачать'}
                      </Text>
                    </Pressable>
                  ) : null}
                </>
              ) : null}
              {m.caption ? (
                <Text style={[theme.body, { fontSize: options.font }]}>
                  {m.caption}
                </Text>
              ) : null}
              {m.edited ? (
                <Text style={[theme.muted, s.edited]}>изменено</Text>
              ) : null}
              {kind || (voice && m.ready) ? (
                <Pressable
                  onPress={() => menu(m)}
                  accessibilityRole="button"
                  accessibilityLabel="Меню сообщения"
                  hitSlop={6}
                >
                  <Text style={[theme.author, s.more]}>•••</Text>
                </Pressable>
              ) : null}
              {votes.length ? (
                <View style={s.votes}>
                  {[...new Set(votes)].map(emoji => (
                    <Pressable
                      key={emoji}
                      onPress={() => react(m, emoji)}
                      style={[
                        s.vote,
                        m.reactions?.[room.deviceId] === emoji && s.chosen,
                      ]}
                    >
                      <Text style={[theme.body, { fontSize: options.font }]}>
                        {emoji} {votes.filter(x => x === emoji).length}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              <View style={s.stamp}>
                {m.sentAt ? (
                  <Text style={theme.receipt}>{clockLabel(m.sentAt)}</Text>
                ) : null}
                {m.mine ? (
                  <Text
                    accessibilityLabel={status}
                    style={[
                      theme.receipt,
                      status === 'Прочитано' && theme.author,
                      !!seq && s.checks,
                    ]}
                  >
                    {!seq ? '◷' : status === 'Отправлено' ? '✓' : '✓✓'}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          );
          const divider =
            !m.mine && seq === boundary.current ? (
              <Text style={[s.divider, theme.bubble, theme.author]}>
                Новые сообщения
              </Text>
            ) : null;
          const sender = showAvatar
            ? room.members.find(member => member.id === m.sender)
            : undefined;
          const content = showAvatar ? (
            <View style={s.incoming}>
              <View style={s.avatar}>
                <Avatar name={m.name} photo={sender?.photo} size={32} />
              </View>
              {bubble}
            </View>
          ) : (
            bubble
          );
          // An inverted FlatList reverses the cell's direct children.
          return (
            <View>
              {history(previous?.row ?? (room.more ? m.row : 0), m.row)}
              {date}
              {divider}
              <ReplySwipe
                disabled={choosing || playing === m.key}
                reply={() => reply(m)}
              >
                <View pointerEvents={choosing ? 'none' : 'auto'}>
                  {content}
                </View>
                {choosing ? (
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: chosen }}
                    accessibilityLabel={m.text}
                    style={StyleSheet.absoluteFill}
                    onPress={() => toggle(m)}
                  />
                ) : null}
              </ReplySwipe>
            </View>
          );
        }}
      />
      {!historical && scroll === 'away' && contentHeight > viewport + 40 ? (
        <Pressable
          style={[s.down, theme.bubble]}
          accessibilityRole="button"
          accessibilityLabel={
            'К последним сообщениям. Непрочитанных: ' + unread
          }
          onPress={() =>
            list.current?.scrollToOffset({ offset: 0, animated: true })
          }
        >
          {unread > 0 ? (
            <Text style={s.count}>{unread > 99 ? '99+' : unread}</Text>
          ) : null}
          <Text style={[theme.author, s.arrow]}>↓</Text>
        </Pressable>
      ) : null}
      {viewer ? (
        <MediaViewer
          item={viewer}
          position={position.current}
          close={() => show(undefined)}
        />
      ) : null}
    </View>
  );
}
const s = StyleSheet.create({
  down: {
    position: 'absolute',
    right: 4,
    bottom: 10,
    width: 46,
    height: 46,
    borderRadius: 23,
    elevation: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  count: {
    position: 'absolute',
    top: -11,
    backgroundColor: '#006C58',
    color: 'white',
    paddingHorizontal: 7,
    borderRadius: 12,
    lineHeight: 22,
    fontWeight: '700',
  },
  arrow: { fontSize: 25 },
  voice: { paddingVertical: 8 },
  audio: { width: 1, height: 1 },
  chosen: { borderWidth: 2, borderColor: '#00AE91' },
  votes: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  vote: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 16,
    backgroundColor: '#00AA881C',
  },
  divider: {
    alignSelf: 'center',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 16,
    marginVertical: 8,
  },
  stamp: {
    flexDirection: 'row',
    gap: 4,
    alignSelf: 'flex-end',
    alignItems: 'center',
  },
  list: { flex: 1 },
  more: { textAlign: 'right', letterSpacing: 2 },
  quote: { borderLeftWidth: 3, paddingLeft: 8 },
  edited: { fontSize: 11 },
  incoming: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  avatar: { marginBottom: 5 },
  checks: { fontSize: 8 },
  expand: { position: 'absolute', right: 6, top: 6 },
  bubble: {
    padding: 12,
    gap: 6,
    flexShrink: 1,
    borderRadius: 18,
    maxWidth: '92%',
    alignSelf: 'flex-start',
    marginVertical: 5,
  },
  mine: { alignSelf: 'flex-end' },
});
const day = StyleSheet.create({
  bubble: { backgroundColor: '#FFFFFF' },
  mine: { backgroundColor: '#C9F9EA' },
  author: { color: '#006C58', fontSize: 13 },
  receipt: { color: '#36655D', fontSize: 12, textAlign: 'right' },
  body: { color: '#081224', fontSize: 16 },
  muted: { color: '#465A70', fontSize: 14 },
});
const night = StyleSheet.create({
  bubble: { backgroundColor: '#162A49' },
  mine: { backgroundColor: '#11433F' },
  author: { color: '#63F1C7', fontSize: 13 },
  receipt: { color: '#B4CACC', fontSize: 12, textAlign: 'right' },
  body: { color: 'white', fontSize: 16 },
  muted: { color: '#BACBE0', fontSize: 14 },
});
const mediaStyles = StyleSheet.create({
  media: {
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#061020',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  play: {
    fontSize: 24,
    color: '#fff',
    backgroundColor: '#081224BB',
    borderRadius: 28,
    width: 52,
    lineHeight: 52,
    textAlign: 'center',
  },
  link: { paddingVertical: 10 },
});
