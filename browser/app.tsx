import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { reactions, type Message } from '../src/protocol';
import { matches, filters, type Filter } from '../src/search';
import { identity, session, type Session } from './sealed';
import { useCalls } from '../src/calls';
import { media, CallScreen } from './CallScreen';
import { Direct } from './rtc';
import {
  key,
  label,
  empty,
  project,
  type Threads,
  type Item,
  type Member,
} from './messages';

type Packet = {
  media?: { id: string; host: string; port: number };
  fileLimit?: number;
  v: number;
  state: string;
  code?: string;
  token?: string;
  self?: string;
  owner: string;
  title: string;
  members: Member[];
  messages: Item[];
  more: boolean;
  error?: string;
  signal?: { from: string; data: { box: string; call?: { box?: string } } };
};
type Action = Pick<
  Message,
  'text' | 'interaction' | 'change' | 'target' | 'replyTo' | 'forwardedFrom'
>;
function Avatar({ user }: { user: Member }) {
  return (
    <span className="avatar">
      {user.photo ? (
        <img alt="" src={'data:image/jpeg;base64,' + user.photo} />
      ) : user.id ? (
        user.name[0].toUpperCase()
      ) : (
        '#'
      )}
      {user.id && user.online && <i />}
    </span>
  );
}
function Search({
  messages,
  close,
  go,
}: {
  messages: Item[];
  close: () => void;
  go: (id: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [query, search] = useState(''),
    [kind, filter] = useState<Filter>('all');
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const rows = messages.filter(m => matches(m, kind, query)).reverse();
  return (
    <dialog
      ref={ref}
      className="search"
      aria-label="Поиск по чату"
      onCancel={close}
    >
      <div className="search-head">
        <input
          type="search"
          aria-label="Поиск по сообщениям"
          placeholder="Текст, подпись или имя файла"
          autoFocus
          maxLength={200}
          value={query}
          onChange={e => search(e.target.value)}
        />
        <button onClick={close} aria-label="Закрыть">
          ✕
        </button>
      </div>
      <div className="filters">
        {(Object.keys(filters) as Filter[]).map(k => (
          <button key={k} aria-pressed={kind === k} onClick={() => filter(k)}>
            {filters[k]}
          </button>
        ))}
      </div>
      <small>
        {rows.length ? 'Найдено: ' + rows.length : 'Ничего не найдено'} · В этом
        сеансе
      </small>
      <div className="results">
        {rows.map(m => (
          <button
            key={key(m)}
            onClick={() => {
              ref.current?.close();
              close();
              go(key(m));
            }}
          >
            <small>
              {m.name} ·{' '}
              {m.sentAt ? new Date(m.sentAt).toLocaleString('ru') : ''}
            </small>
            <span>
              {m.text}
              {m.caption ? ' · ' + m.caption : ''}
            </span>
          </button>
        ))}
      </div>
    </dialog>
  );
}
function Chat() {
  const [searching, setSearching] = useState(false);
  const [name, setName] = useState(''),
    [status, setStatus] = useState(''),
    [title, setTitle] = useState(''),
    [code, setCode] = useState('');
  const [connected, setConnected] = useState(false),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  const sessions = useRef(new Map<string, Session>());
  function privateSession(id: string) {
    const channel = sessions.current.get(id);
    if (!channel) throw Error('Нет ключа собеседника');
    return channel;
  }
  const maxFile = useRef(2 ** 31);
  const [members, setMembers] = useState<Member[]>([]),
    [threads, setThreads] = useState<Threads>({});
  const [chat, select] = useState(''),
    [draft, setDraft] = useState(''),
    [menu, setMenu] = useState(''),
    [forward, setForward] = useState(false),
    [mobileList, setList] = useState(false);
  const [context, setContext] = useState<{ target: string; edit: boolean }>();
  const [routes, setRoutes] = useState<Record<string, string>>({});
  const current = useRef(''),
    roster = useRef<Member[]>([]),
    self = useRef(''),
    owner = useRef(''),
    token = useRef(''),
    follow = useRef(true);
  const socket = useRef<WebSocket | null>(null),
    rtc = useRef<Direct | null>(null),
    feed = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null),
    flight = useRef<AbortController | null>(null);
  const timer = useRef(0);
  const allocation = useRef<{
    id: string;
    resolve: (a: { media?: Packet['media'] }) => void;
  } | null>(null);
  const phone = useCalls(
    {
      ...media,
      allocate: (peer, id, ufrag) =>
        new Promise(resolve => {
          if (peer === owner.current) return resolve({});
          allocation.current = { id, resolve };
          wire({ chat: peer, media: { id, ufrag } });
          window.setTimeout(() => {
            if (allocation.current?.id === id) {
              allocation.current = null;
              resolve({});
            }
          }, 1800);
        }),
    },
    async (id, value) => {
      const ws = socket.current;
      const payload =
        id === owner.current
          ? value
          : {
              box: await privateSession(id).pack(value, 'call:' + self.current),
            };
      if (ws !== socket.current) throw Error('Disconnected');
      wire({ chat: id, call: payload });
    },
    show,
    title || undefined,
    members,
  );
  const active = !!title;
  const group: Member = { id: '', name: title, online: true };
  const chats = [group, ...members];
  const selected = chats.find(x => x.id === chat);
  const messages = threads[chat]?.items ?? [];
  const lookup = (id?: string) => messages.find(x => key(x) === id);
  const chosen = lookup(menu),
    reference = lookup(context?.target);
  const route = !chat
    ? members.filter(m => m.online).length + 1 + ' онлайн'
    : !selected?.online
    ? 'Не в сети'
    : chat === owner.current
    ? 'Напрямую · владелец комнаты'
    : routes[chat] === 'direct'
    ? 'Напрямую · WebRTC'
    : routes[chat] === 'connecting'
    ? 'Проверяем прямую связь…'
    : 'Сквозное шифрование · через сервер';
  function show(text: string) {
    clearTimeout(timer.current);
    setNotice(text);
    timer.current = window.setTimeout(() => setNotice(''), 4200);
  }
  function closeMenu() {
    setMenu('');
    setForward(false);
  }
  function leave(reason = '') {
    socket.current?.close();
    socket.current = null;
    rtc.current?.close();
    rtc.current = null;
    flight.current?.abort();
    sessions.current.clear();
    token.current = '';
    self.current = '';
    current.current = '';
    roster.current = [];
    follow.current = true;
    setConnected(false);
    setMembers([]);
    setTitle('');
    setCode('');
    setThreads({});
    setStatus(reason);
    setDraft('');
    setNotice('');
    setContext(undefined);
    select('');
    setRoutes({});
    setList(false);
    closeMenu();
  }
  function clearUnread(id: string) {
    setThreads(old =>
      old[id]?.unread ? { ...old, [id]: { ...old[id], unread: 0 } } : old,
    );
  }
  function open(id: string) {
    setSearching(false);
    current.current = id;
    select(id);
    follow.current = true;
    setList(false);
    clearUnread(id);
    setContext(undefined);
    setDraft('');
    closeMenu();
    if (roster.current.find(m => m.id === id)?.browser) rtc.current?.start(id);
  }
  function receive(batch: Item[]) {
    const visible =
      document.hasFocus() && follow.current ? current.current : null;
    const user = self.current;
    setThreads(old => project(old, batch, visible, user));
  }
  useEffect(() => {
    const stop = () => leave(),
      focus = () => {
        if (follow.current) clearUnread(current.current);
      };
    window.addEventListener('pagehide', stop);
    window.addEventListener('focus', focus);
    return () => {
      window.removeEventListener('pagehide', stop);
      window.removeEventListener('focus', focus);
    };
  }, []);
  useEffect(() => {
    if (feed.current && follow.current)
      feed.current.scrollTop = feed.current.scrollHeight;
  }, [messages, chat, mobileList]);
  function wire(data: object) {
    if (socket.current?.readyState !== WebSocket.OPEN)
      throw Error('Соединение прервано');
    socket.current.send(JSON.stringify(data));
  }
  function join() {
    if (!name.trim() || socket.current) return;
    const ws = new WebSocket('wss://' + location.host + '/chat');
    socket.current = ws;
    setStatus('Подключение…');
    setConnected(true);
    follow.current = true;
    let poll: number;
    const pair = identity();
    const unavailable = new Set<string>();
    ws.onopen = () =>
      pair
        .then(local => {
          if (socket.current === ws)
            ws.send(JSON.stringify({ name: name.trim(), spki: local.spki }));
        })
        .catch(() => ws.close());
    let queue = Promise.resolve();
    ws.onmessage = e => {
      queue = queue
        .then(() => processPacket(e))
        .catch(() => {
          if (socket.current === ws)
            leave('Не удалось проверить защищённый канал. Войдите снова.');
        });
    };
    ws.onclose = () => {
      clearTimeout(poll);
      if (socket.current === ws) leave('Соединение закрыто. Войдите снова.');
    };
    const processPacket = async (e: MessageEvent) => {
      if (socket.current !== ws) return;
      clearTimeout(poll);
      const data: Packet = JSON.parse(e.data);
      if (data.media && allocation.current?.id === data.media.id) {
        allocation.current.resolve({ media: data.media });
        allocation.current = null;
      }
      if (data.v !== 1) return leave('Версия протокола не поддерживается.');
      if (data.state === 'denied') return leave('Заявка отклонена');
      if (data.state === 'pending') {
        setStatus('Ожидание решения');
        setCode(data.code!);
      } else if (data.state === 'ok') {
        maxFile.current = data.fileLimit ?? 2 ** 31;
        if (data.token) {
          token.current = data.token;
          self.current = data.self!;
          owner.current = data.owner;
          rtc.current = new Direct(
            self.current,
            id => roster.current.find(m => m.id === id && m.online),
            (id, signal) => {
              privateSession(id)
                .pack(signal, 'rtc:' + self.current)
                .then(box => {
                  if (socket.current === ws)
                    wire({ chat: id, signal: { box } });
                })
                .catch(() => ws.close());
            },
            (id, value) => setRoutes(old => ({ ...old, [id]: value })),
            item => {
              if (!item.size || item.size <= maxFile.current) receive([item]);
            },
          );
        }
        const local = await pair;
        if (socket.current !== ws) return;
        for (const member of data.members) {
          if (member.id === owner.current || !member.online) continue;
          const old = sessions.current.get(member.id);
          if (old && old.spki !== member.spki) {
            rtc.current?.close(member.id);
            unavailable.add(member.id);
            show('Ключ собеседника изменился. Войдите заново и сверьте код.');
          }
          if (unavailable.has(member.id)) continue;
          if (!old) {
            const channel = await session(local, self.current, member).catch(
              () => undefined,
            );
            if (!channel) {
              unavailable.add(member.id);
              show('Не удалось проверить ключ участника');
              continue;
            }
            if (socket.current !== ws) return;
            sessions.current.set(member.id, channel);
          }
        }
        const next = data.members
          .filter(m => !unavailable.has(m.id))
          .map(m => ({
            ...m,
            photo:
              m.photo ||
              (m.hasPhoto
                ? roster.current.find(x => x.id === m.id)?.photo
                : undefined),
          }));
        for (const old of roster.current)
          if (old.browser && !next.some(x => x.id === old.id && x.online))
            rtc.current?.close(old.id);
        roster.current = next;
        setMembers(next);
        setTitle(data.title);
        setCode('');
        if (data.signal && !unavailable.has(data.signal.from)) {
          const { from, data: signal } = data.signal;
          if (signal.call) {
            const value =
              from === owner.current
                ? signal.call
                : await privateSession(from)
                    .unpack(signal.call.box ?? '', 'call:' + from)
                    .catch(() => null);
            if (
              socket.current === ws &&
              next.some(m => m.id === from && m.online)
            )
              phone.calls.receive(from, value);
          } else {
            const decoded = await privateSession(from).unpack(
              signal.box,
              'rtc:' + from,
            );
            if (socket.current === ws) await rtc.current?.accept(from, decoded);
          }
        }
        if (data.messages.length) {
          const batch = await Promise.all(
            data.messages
              .filter(m => !unavailable.has(m.chat))
              .map(m =>
                m.chat && m.chat !== owner.current
                  ? privateSession(m.chat).read(m, name.trim() + ' · Web')
                  : m,
              ),
          );
          if (socket.current !== ws) return;
          receive(batch.filter((m): m is Item => !!m));
        }
        if (data.error) show(data.error);
      } else return leave('Нет доступа');
      poll = window.setTimeout(
        () => {
          if (socket.current === ws && ws.readyState === 1)
            wire({
              chat: current.current,
              read: document.hasFocus() && follow.current,
            });
        },
        data.more ? 65 : 1000,
      );
    };
  }
  async function send(
    to: string,
    action: Action,
    original?: Item,
    file?: File,
  ) {
    const direct = rtc.current;
    if (original?.direct && !direct?.ready(to)) {
      show('Прямая связь потеряна');
      return false;
    }
    if (direct?.ready(to) && (!original || original.direct)) {
      try {
        if (file && file.size > 128 * 1024 * 1024)
          throw Error('Прямой файл ограничен 128 МиБ');
        const item: Item = {
          ...action,
          chat: to,
          sender: self.current,
          name: name.trim() + ' · Web',
          messageId: crypto.randomUUID(),
          sentAt: Date.now(),
          direct: true,
        };
        if (file) {
          item.file = file;
          item.size = file.size;
          const hash = await crypto.subtle.digest(
            'SHA-256',
            await file.arrayBuffer(),
          );
          item.version = Array.from(new Uint8Array(hash), n =>
            n.toString(16).padStart(2, '0'),
          ).join('');
        }
        await direct.send(item);
        if (direct === rtc.current) receive([item]);
        return true;
      } catch (e) {
        show(e instanceof Error ? e.message : 'Сообщение не отправлено');
        return false;
      }
    }
    if (to && routes[to] === 'connecting') {
      show('Дождитесь проверки прямой связи');
      return false;
    }
    if (to && to !== owner.current) {
      try {
        const ws = socket.current;
        const messageId = crypto.randomUUID();
        const box = await privateSession(to).pack(
          { ...action, messageId, sentAt: Date.now() },
          'msg:' + self.current + ':' + messageId,
        );
        if (socket.current !== ws) return false;
        wire({ chat: to, messageId, box });
      } catch {
        show('Нет защищённого соединения');
        return false;
      }
    } else wire({ ...action, chat: to });
    return true;
  }
  async function fileBody(item: Item, controller: AbortController) {
    if (item.file) return item.file;
    if (item.direct && rtc.current) return rtc.current.download(item);
    const response = await fetch('/download', {
      method: 'POST',
      headers: {
        'x-session': token.current,
        'x-key': key(item),
        'x-chat': item.chat,
      },
      body: '',
      signal: controller.signal,
    });
    if (!response.ok) throw Error();
    const blob = await response.blob();
    if (item.chat && item.chat !== owner.current)
      return privateSession(item.chat).file(
        blob,
        key(item),
        item.size!,
        false,
        controller.signal,
      );
    if (blob.size !== item.size) throw Error();
    return blob;
  }
  async function transfer(
    to: string,
    file?: File,
    item?: Item,
    forwarding = false,
  ) {
    if (flight.current || !token.current) return;
    const controller = new AbortController();
    flight.current = controller;
    setBusy(true);
    clearTimeout(timer.current);
    setNotice(file || forwarding ? 'Отправляем файл…' : 'Скачиваем файл…');
    try {
      if (item) {
        const blob = await fileBody(item, controller);
        if (!forwarding) {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = item.text.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 60000);
          show('Файл загружен');
          return;
        }
        file = new File([blob], item.text);
      }
      if (
        !file ||
        !file.size ||
        file.size > maxFile.current ||
        file.name.length > 200 ||
        controller.signal.aborted
      )
        throw Error();
      const replyTo =
        !forwarding && reference && !context?.edit ? key(reference) : undefined;
      if (rtc.current?.ready(to)) {
        if (
          !(await send(
            to,
            { text: file.name, replyTo, forwardedFrom: item?.name },
            undefined,
            file,
          ))
        )
          return;
      } else {
        if (routes[to] === 'connecting') throw Error();
        const channel =
          to && to !== owner.current ? privateSession(to) : undefined;
        const messageId = crypto.randomUUID(),
          id = self.current + ':' + messageId;
        const encrypted = channel
          ? await channel.file(file, id, file.size, true, controller.signal)
          : file;
        if (encrypted.size > 2 ** 31) throw Error();
        const box = channel
          ? await channel.pack(
              {
                messageId,
                text: file.name,
                sentAt: Date.now(),
                size: file.size,
                replyTo,
                forwardedFrom: item?.forwardedFrom ?? item?.name,
              },
              'msg:' + id,
            )
          : undefined;
        const response = await fetch('/upload', {
          method: 'POST',
          headers: {
            'x-session': token.current,
            'x-chat': to,
            ...(box
              ? { 'x-box': box, 'x-id': messageId, 'x-name': 'sealed' }
              : {
                  'x-reply': replyTo ?? '',
                  'x-forwarded': encodeURIComponent(
                    item?.forwardedFrom ?? item?.name ?? '',
                  ),
                  'x-name': encodeURIComponent(file.name),
                }),
          },
          body: encrypted,
          signal: controller.signal,
        });
        if (!response.ok) throw Error();
      }
      if (forwarding) open(to);
      else setContext(undefined);
      show('Файл отправлен');
    } catch {
      if (!controller.signal.aborted)
        show('Не удалось передать файл. Проверьте подключение и размер.');
    } finally {
      setBusy(false);
      flight.current = null;
    }
  }
  function react(m: Item, emoji: string) {
    closeMenu();
    void send(
      chat,
      {
        interaction: 'reaction',
        target: key(m),
        text: m.votes?.[self.current] === emoji ? 'none' : emoji,
      },
      m,
    );
  }
  function jump(id: string) {
    const el = document.getElementById(id);
    if (!el) return show('Сообщение больше не доступно');
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1800);
  }
  return (
    <main className={active ? 'live ' + (mobileList ? 'show-list' : '') : ''}>
      <CallScreen
        {...phone}
        name={members.find(m => m.id === phone.view?.peer)?.name}
      />
      <aside>
        <header>
          <svg
            viewBox="0 0 42 36"
            width="38"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinejoin="round"
          >
            <path d="M7 3H21Q26 3 26 8V17Q26 22 21 22H12L5 27V21Q2 20 2 16V8Q2 3 7 3Z" />
            <path d="M30 11H34Q39 11 39 16V24Q39 28 36 29V34L29 29H20Q16 29 16 26" />
          </svg>
          Pysh Chat <small>WEB</small>
        </header>
        {!connected ? (
          <section>
            <h1>Войти в комнату</h1>
            <p>Введите своё имя и сверьте код заявки с владельцем комнаты.</p>
            <form
              id="join"
              onSubmit={e => {
                e.preventDefault();
                join();
              }}
            >
              <label>
                Ваше имя
                <input
                  required
                  maxLength={34}
                  autoComplete="nickname"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="Например, Антон"
                />
              </label>
              <button>Отправить заявку →</button>
            </form>
            <p role="status">{status}</p>
          </section>
        ) : !active ? (
          <section id="session">
            <h1>Подключение</h1>
            <p role="status">{status}</p>
            <div id="verify" hidden={!code}>
              Код для сверки<strong>{code}</strong>
            </div>
            <button onClick={() => leave()}>Отменить</button>
          </section>
        ) : (
          <>
            <nav aria-label="Чаты">
              {chats.map(user => {
                const thread = threads[user.id] ?? empty,
                  last = thread.items.at(-1);
                return (
                  <div key={user.id}>
                    {user === group ? (
                      <h3>Общий чат</h3>
                    ) : user === members[0] ? (
                      <h3>Личные чаты</h3>
                    ) : null}
                    <button
                      className={
                        'contact ' + (user.id === chat ? 'selected' : '')
                      }
                      onClick={() => open(user.id)}
                    >
                      <Avatar user={user} />
                      <span>
                        <b>{user.name}</b>
                        <span>
                          {last
                            ? label(last)
                            : !user.id
                            ? 'Все участники'
                            : !user.online
                            ? 'Не в сети'
                            : user.id === owner.current
                            ? 'Владелец · В сети'
                            : user.browser
                            ? 'Браузер · В сети'
                            : 'Android · В сети'}
                        </span>
                      </span>
                      {!!thread.unread && <em>{thread.unread}</em>}
                    </button>
                  </div>
                );
              })}
            </nav>
            <div className="account">
              <b>{name}</b>
              <button id="leave" onClick={() => leave()}>
                Выйти
              </button>
            </div>
          </>
        )}
        {!active && <footer>Локальная сеть · Pysh Chat 0.1.11</footer>}
      </aside>
      {!active ? (
        <section id="idle">
          <div className="radar">
            <i />
            <b>•••</b>
          </div>
          <h2>Чат без интернета</h2>
          <p>
            Сообщения и файлы передаются
            <br />в вашей локальной сети.
          </p>
        </section>
      ) : (
        <section id="chat">
          <div className="bar">
            <button
              className="back"
              onClick={() => setList(true)}
              aria-label="К чатам"
            >
              ←
            </button>
            {selected && <Avatar user={selected} />}
            <div>
              <b>{selected?.name ?? 'Участник вышел'}</b>
              <span>{route}</span>
              {chat && sessions.current.has(chat) && (
                <button
                  title="Проверить код"
                  onClick={() =>
                    alert(
                      'Сравните этот код лично с собеседником. Если коды отличаются, не отправляйте сообщения.\n' +
                        privateSession(chat).code,
                    )
                  }
                >
                  🔒 {privateSession(chat).code}
                </button>
              )}
            </div>
            {chat && selected?.online && (
              <>
                <button
                  aria-label="Аудиозвонок"
                  title="Аудиозвонок"
                  onClick={() => phone.calls.dial(chat, false)}
                >
                  ☎
                </button>
                <button
                  aria-label="Видеозвонок"
                  title="Видеозвонок"
                  onClick={() => phone.calls.dial(chat, true)}
                >
                  <svg
                    width="20"
                    height="16"
                    viewBox="0 0 20 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                  >
                    <rect x="1" y="2" width="12" height="12" rx="3" />
                    <path d="M13 6l6-3v10l-6-3Z" />
                  </svg>
                </button>
              </>
            )}
            <button
              aria-label="Поиск по чату"
              onClick={() => setSearching(true)}
            >
              Поиск
            </button>
            {searching && (
              <Search
                key={chat}
                messages={messages}
                close={() => setSearching(false)}
                go={jump}
              />
            )}
          </div>
          <div
            id="messages"
            ref={feed}
            onScroll={e => {
              const el = e.currentTarget;
              follow.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 50;
              if (follow.current) clearUnread(chat);
            }}
          >
            {!messages.length && <p>Пока нет сообщений. Напишите первым.</p>}
            {messages.map(m => {
              const quote = lookup(m.replyTo),
                mine = m.sender === self.current;
              return (
                <article
                  id={key(m)}
                  key={key(m)}
                  className={mine ? 'mine' : ''}
                  onClick={() => setMenu(key(m))}
                  onContextMenu={e => {
                    e.preventDefault();
                    setMenu(key(m));
                  }}
                >
                  <button className="dots" aria-label="Действия с сообщением">
                    •••
                  </button>
                  {!chat && <b>{m.name}</b>}
                  {m.forwardedFrom && <b>Переслано от {m.forwardedFrom}</b>}
                  {m.replyTo && (
                    <button
                      className="quote"
                      onClick={e => {
                        e.stopPropagation();
                        jump(m.replyTo!);
                      }}
                    >
                      {quote ? (
                        <>
                          <b>{quote.name}</b>
                          {label(quote).slice(0, 120)}
                        </>
                      ) : (
                        'Оригинал недоступен'
                      )}
                    </button>
                  )}
                  {m.version ? (
                    <>
                      <button
                        className="file"
                        disabled={busy}
                        onClick={e => {
                          e.stopPropagation();
                          void transfer(chat, undefined, m);
                        }}
                      >
                        ↓ {m.text} · {Math.ceil(m.size! / 1024)} КБ
                      </button>
                      {m.caption}
                    </>
                  ) : (
                    m.text
                  )}
                  <div className="votes">
                    {[...new Set(Object.values(m.votes ?? {}))].map(emoji => (
                      <button
                        key={emoji}
                        aria-pressed={m.votes?.[self.current] === emoji}
                        onClick={e => {
                          e.stopPropagation();
                          react(m, emoji);
                        }}
                      >
                        {emoji}{' '}
                        {
                          Object.values(m.votes!).filter(x => x === emoji)
                            .length
                        }
                      </button>
                    ))}
                  </div>
                  <time>
                    {m.edited ? 'изменено · ' : ''}
                    {m.sentAt
                      ? new Date(m.sentAt).toLocaleTimeString('ru', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : ''}
                  </time>
                </article>
              );
            })}
          </div>
          {reference && (
            <div className="context">
              <div>
                <b>
                  {context?.edit
                    ? 'Редактирование'
                    : 'Ответ: ' + reference.name}
                </b>
                <span>{label(reference)}</span>
              </div>
              <button
                aria-label="Отменить"
                onClick={() => {
                  if (context?.edit) setDraft('');
                  setContext(undefined);
                }}
              >
                ×
              </button>
            </div>
          )}
          <form
            id="compose"
            onSubmit={async e => {
              e.preventDefault();
              if (!draft.trim() || !selected?.online) return;
              if (context && !reference) {
                show('Оригинал удалён');
                setContext(undefined);
                return;
              }
              const text = draft.trim();
              if (
                await send(
                  chat,
                  context?.edit
                    ? { text, change: 'edit', target: context.target }
                    : { text, replyTo: context?.target },
                  context?.edit ? reference : undefined,
                )
              ) {
                follow.current = true;
                setDraft('');
                setContext(undefined);
              }
            }}
          >
            <label className="icon" hidden={maxFile.current === 0}>
              ＋
              <input
                type="file"
                disabled={
                  maxFile.current === 0 ||
                  busy ||
                  !selected?.online ||
                  !!context?.edit ||
                  routes[chat] === 'connecting'
                }
                aria-label="Прикрепить файл"
                onChange={e => {
                  const file = e.target.files?.[0];
                  if (file && file.size > maxFile.current) {
                    show(
                      maxFile.current
                        ? 'Лимит комнаты: ' + maxFile.current / 1048576 + ' МиБ'
                        : 'Вложения отключены владельцем',
                    );
                    e.target.value = '';
                    return;
                  }
                  if (file) void transfer(chat, file);
                  e.target.value = '';
                }}
              />
            </label>
            <input
              ref={input}
              aria-label="Сообщение"
              autoComplete="off"
              maxLength={3000}
              placeholder="Сообщение"
              disabled={!selected?.online}
              value={draft}
              onChange={e => setDraft(e.target.value)}
              required
            />
            <button
              aria-label="Отправить"
              disabled={!selected?.online || routes[chat] === 'connecting'}
            >
              ➤
            </button>
          </form>
          {chosen && (
            <div className="shade" onClick={closeMenu}>
              <dialog
                open
                onClick={e => e.stopPropagation()}
                onKeyDown={e => {
                  if (e.key === 'Escape') closeMenu();
                }}
              >
                {forward ? (
                  <>
                    <h3>Переслать в…</h3>
                    {chats
                      .filter(x => x.id !== chat && x.online)
                      .map(x => (
                        <button
                          key={x.id}
                          onClick={async () => {
                            closeMenu();
                            if (x.browser && !rtc.current?.ready(x.id)) {
                              rtc.current?.start(x.id);
                              for (
                                let n = 0;
                                n < 40 && !rtc.current?.ready(x.id);
                                n++
                              )
                                await new Promise(r => setTimeout(r, 250));
                            }
                            if (!socket.current) return;
                            if (chosen.version)
                              return transfer(x.id, undefined, chosen, true);
                            if (
                              await send(x.id, {
                                text: chosen.text,
                                forwardedFrom:
                                  chosen.forwardedFrom ?? chosen.name,
                              })
                            )
                              open(x.id);
                          }}
                        >
                          {x.name}
                        </button>
                      ))}
                  </>
                ) : (
                  <>
                    <div className="votes">
                      {reactions.map(emoji => (
                        <button
                          key={emoji}
                          onClick={() => react(chosen, emoji)}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                    <button
                      autoFocus
                      onClick={() => {
                        setContext({ target: menu, edit: false });
                        closeMenu();
                        input.current?.focus();
                      }}
                    >
                      Ответить
                    </button>
                    <button onClick={() => setForward(true)}>Переслать</button>
                    <button
                      onClick={async () => {
                        closeMenu();
                        try {
                          await navigator.clipboard.writeText(label(chosen));
                          show('Скопировано');
                        } catch {
                          show('Браузер запретил копирование');
                        }
                      }}
                    >
                      Копировать
                    </button>
                    {chosen.sender === self.current && (
                      <>
                        <button
                          onClick={() => {
                            setContext({ target: menu, edit: true });
                            setDraft(
                              chosen.version
                                ? chosen.caption ?? ''
                                : chosen.text,
                            );
                            closeMenu();
                            input.current?.focus();
                          }}
                        >
                          Редактировать
                        </button>
                        <button
                          className="danger"
                          onClick={() => {
                            if (confirm('Удалить сообщение у всех?'))
                              void send(
                                chat,
                                {
                                  text: 'Удалено',
                                  target: menu,
                                  change: 'delete',
                                },
                                chosen,
                              );
                            closeMenu();
                          }}
                        >
                          Удалить у всех
                        </button>
                      </>
                    )}
                  </>
                )}
                <button onClick={closeMenu}>Отмена</button>
              </dialog>
            </div>
          )}
        </section>
      )}
      {notice && <output>{notice}</output>}
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Chat />);
