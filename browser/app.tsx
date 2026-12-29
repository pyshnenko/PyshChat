import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Message } from '../src/protocol';

type Item = Message & { row: number };
type Packet = {
  v: number;
  state: 'pending' | 'denied' | 'ok';
  code?: string;
  token?: string;
  self?: string;
  title: string;
  online: number;
  messages: Item[];
  more: boolean;
};
const key = (m: Message) => m.sender + ':' + m.messageId;
function project(previous: Item[], batch: Item[]) {
  const items = new Map(previous.map(m => [key(m), m]));
  for (const m of batch) {
    if (m.interaction) continue;
    if (m.target && m.change) {
      const original = items.get(m.target);
      if (m.change === 'delete') items.delete(m.target);
      else if (original)
        items.set(m.target, {
          ...original,
          ...(original.version ? { caption: m.text } : { text: m.text }),
          edited: true,
        });
    } else if (!m.deleted) items.set(key(m), m);
  }
  return [...items.values()].slice(-300);
}
function Chat() {
  const [name, setName] = useState('');
  const [status, setStatus] = useState('');
  const [info, setInfo] = useState({ title: '', online: 0, code: '' });
  const [messages, setMessages] = useState<Item[]>([]);
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(false);
  const socket = useRef<WebSocket | null>(null);
  const feed = useRef<HTMLDivElement>(null);
  const self = useRef(''),
    token = useRef('');
  const follow = useRef(true);
  const flight = useRef<AbortController | null>(null);
  const active = !!info.title;
  function leave(reason = '') {
    socket.current?.close();
    socket.current = null;
    flight.current?.abort();
    token.current = '';
    self.current = '';
    setConnected(false);
    setInfo({ title: '', online: 0, code: '' });
    setMessages([]);
    setStatus(reason);
    setDraft('');
    setNotice('');
  }
  useEffect(() => {
    const stop = () => leave();
    window.addEventListener('pagehide', stop);
    return () => window.removeEventListener('pagehide', stop);
  }, []);
  useEffect(() => {
    if (feed.current && follow.current)
      feed.current.scrollTop = feed.current.scrollHeight;
  }, [messages]);
  function join() {
    if (!name.trim() || socket.current) return;
    const ws = new WebSocket('wss://' + location.host + '/chat');
    socket.current = ws;
    setStatus('Подключение…');
    setConnected(true);
    follow.current = true;
    let timer: number;
    function sync() {
      if (socket.current === ws && ws.readyState === WebSocket.OPEN)
        ws.send(
          JSON.stringify({ read: document.hasFocus() && follow.current }),
        );
    }
    ws.onopen = () => ws.send(JSON.stringify({ name: name.trim() }));
    ws.onclose = () => {
      clearTimeout(timer);
      if (socket.current === ws)
        leave(
          'Соединение закрыто. Проверьте доступ у владельца и войдите снова.',
        );
    };
    ws.onmessage = e => {
      if (socket.current !== ws) return;
      clearTimeout(timer);
      const data: Packet = JSON.parse(e.data);
      if (data.v !== 1) return leave('Версия протокола не поддерживается.');
      if (data.state === 'denied') return leave('Заявка отклонена');
      if (data.state === 'pending') {
        setStatus('Ожидание решения');
        setInfo({ title: '', online: 0, code: data.code! });
      } else if (data.state === 'ok') {
        if (data.token) {
          token.current = data.token;
          self.current = data.self!;
        }
        setStatus('В сети');
        setInfo({ title: data.title, online: data.online, code: '' });
        if (data.messages.length)
          setMessages(old => project(old, data.messages));
      } else return leave('Нет доступа');
      timer = window.setTimeout(sync, data.more ? 50 : 1200);
    };
  }
  async function transfer(file?: File, item?: Item) {
    if (flight.current || !token.current) return;
    const controller = new AbortController();
    flight.current = controller;
    setBusy(true);
    setNotice(file ? 'Отправляем файл…' : 'Скачиваем файл…');
    try {
      if (file && (!file.size || file.size > 2 ** 31 || file.name.length > 200))
        throw Error();
      const headers: Record<string, string> = { 'x-session': token.current };
      if (file) headers['x-name'] = encodeURIComponent(file.name);
      if (item) headers['x-key'] = key(item);
      const response = await fetch(file ? '/upload' : '/download', {
        method: 'POST',
        headers,
        body: file ?? '',
        signal: controller.signal,
      });
      if (!response.ok) throw Error();
      if (item) {
        const blob = await response.blob();
        if (blob.size !== item.size) throw Error();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = item.text.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      }
      setNotice(file ? 'Файл отправлен' : 'Файл загружен');
    } catch {
      if (!controller.signal.aborted)
        setNotice(
          'Не удалось передать файл. Проверьте сеть и размер файла (до 2 ГиБ).',
        );
    } finally {
      setBusy(false);
      flight.current = null;
      window.setTimeout(() => {
        if (!flight.current) setNotice('');
      }, 4000);
    }
  }
  return (
    <main>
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
            <p>
              Страницу раздаёт телефон владельца. После отправки заявки сверьте
              код с ним.
            </p>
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
        ) : (
          <section id="session">
            <h1>{info.title || 'Подключение'}</h1>
            <p id="status" role="status">
              {status}
              {active ? ' · ' + info.online + ' онлайн' : ''}
            </p>
            <div id="verify" hidden={!info.code}>
              Код для сверки<strong>{info.code}</strong>
            </div>
            <button id="leave" onClick={() => leave()}>
              {active ? 'Выйти' : 'Отменить'}
            </button>
          </section>
        )}
        <footer>Локальная сеть · Pysh Chat 0.1.10</footer>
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
            <br />
            через телефон владельца комнаты.
          </p>
        </section>
      ) : (
        <section id="chat">
          <div
            id="messages"
            ref={feed}
            onScroll={e => {
              const el = e.currentTarget;
              follow.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 50;
            }}
          >
            {!messages.length && 'Пока нет сообщений. Напишите первым.'}
            {messages.map(m => (
              <article
                key={key(m)}
                className={m.sender === self.current ? 'mine' : ''}
              >
                <b>{m.name}</b>
                {m.version ? (
                  <>
                    <button
                      disabled={busy}
                      onClick={() => transfer(undefined, m)}
                    >
                      ↓ {m.text} · {Math.ceil(m.size! / 1024)} КБ
                    </button>
                    {m.caption}
                  </>
                ) : (
                  m.text
                )}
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
            ))}
          </div>
          <form
            id="compose"
            onSubmit={e => {
              e.preventDefault();
              if (
                !draft.trim() ||
                socket.current?.readyState !== WebSocket.OPEN
              )
                return;
              socket.current.send(JSON.stringify({ text: draft.trim() }));
              follow.current = true;
              setDraft('');
            }}
          >
            <label className="icon">
              ＋
              <input
                type="file"
                disabled={busy}
                aria-label="Прикрепить файл"
                onChange={e => {
                  const file = e.target.files?.[0];
                  if (file) void transfer(file);
                  e.target.value = '';
                }}
              />
            </label>
            <input
              aria-label="Сообщение"
              autoComplete="off"
              maxLength={3000}
              placeholder="Сообщение"
              value={draft}
              onChange={e => setDraft(e.target.value)}
              required
            />
            <button aria-label="Отправить">➤</button>
          </form>
        </section>
      )}
      {notice && <output>{notice}</output>}
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Chat />);
